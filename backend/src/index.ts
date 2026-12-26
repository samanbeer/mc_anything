import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { detectSystemJava } from './javaManager.js';
import { relayClient } from './relayClient.js';
import {
  accessRoutes,
  authMiddleware,
  isLanAccessAllowed,
  isLoopbackIp,
} from './routes/access.js';
import { backupsRoutes } from './routes/backups.js';
import { contentRoutes } from './routes/content.js';
import { filesRoutes } from './routes/files.js';
import { logsRoutes } from './routes/logs.js';
import { optionsRoutes } from './routes/options.js';
import { playersRoutes } from './routes/players.js';
import { serversRoutes } from './routes/servers.js';
import { softwareRoutes } from './routes/software.js';
import { systemRoutes } from './routes/system.js';
import { tunnelsRoutes } from './routes/tunnels.js';
import { worldsRoutes } from './routes/worlds.js';
import { serverManager } from './serverManager.js';
import { PROJECT_ROOT } from './store.js';
import {
  detectLanIp,
  getRuntimeLabel,
  getSystemStats,
  startSystemSampler,
} from './system.js';
import { startTelemetryHeartbeat } from './telemetry.js';
import type { WsEvent } from './types.js';

const PORT = Number(process.env.PORT ?? '3000');
const HOST = process.env.HOST ?? '0.0.0.0';
const FRONTEND_DIST = path.join(PROJECT_ROOT, 'frontend', 'dist');

const app = new Hono();

app.use('/api/*', cors());
app.use('/api/*', authMiddleware);

function readCoreVersion(): string {
  try {
    const versionFile = path.join(PROJECT_ROOT, 'version.json');
    if (fs.existsSync(versionFile)) {
      const parsed = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
      if (parsed?.coreVersion) return String(parsed.coreVersion);
    }
  } catch {
    // ignore
  }
  return 'dev';
}

// Capture the Core version loaded into RAM at process boot so wrappers can detect
// stale lingering processes after a Core OTA update.
const BOOT_CORE_VERSION = readCoreVersion();

app.get('/api/health', (c) => {
  const servers = serverManager.listServerViews();
  const runningServers = servers.filter(
    (s) => s.status === 'online' || s.status === 'starting' || s.status === 'stopping'
  ).length;
  const diskVersion = readCoreVersion();
  return c.json({
    ok: true,
    version: BOOT_CORE_VERSION,
    diskVersion,
    stale: BOOT_CORE_VERSION !== diskVersion,
    runtime: getRuntimeLabel(),
    uptime: process.uptime(),
    runningServers,
  });
});
app.route('/api/auth', accessRoutes);
app.route('/api/system', systemRoutes);
app.route('/api/software', softwareRoutes);
app.route('/api/servers', serversRoutes);
app.route('/api/servers', optionsRoutes);
app.route('/api/servers', logsRoutes);
app.route('/api/servers', playersRoutes);
app.route('/api/servers', filesRoutes);
app.route('/api/servers', worldsRoutes);
app.route('/api/servers', contentRoutes);
app.route('/api/servers', backupsRoutes);
app.route('/api/servers', tunnelsRoutes);

// Static frontend file serving (works identically on Bun and Node.js)
const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function serveStaticFile(reqPath: string): Response | null {
  if (!fs.existsSync(FRONTEND_DIST)) return null;
  const cleanPath = reqPath.split('?')[0];
  let rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  let target = path.resolve(FRONTEND_DIST, rel);

  if (!target.startsWith(FRONTEND_DIST)) {
    return new Response('Forbidden', { status: 403 });
  }

  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    // SPA fallback to index.html for client-side routes
    target = path.join(FRONTEND_DIST, 'index.html');
    if (!fs.existsSync(target)) return null;
  }

  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const body = fs.readFileSync(target);
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': contentType },
  });
}

app.get('*', (c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: 'Not found' }, 404);
  }
  const resp = serveStaticFile(c.req.path);
  if (resp) return resp;
  return c.text(
    'mc_anything backend is running. Build frontend with `npm run build:frontend` to serve the web UI.',
    200
  );
});

// Unified WebSocket hub supporting both Bun native WebSockets and Node `ws`
interface WsClient {
  send(data: string): void;
}

const wsClients = new Set<WsClient>();

function broadcastEvent(event: WsEvent): void {
  if (wsClients.size === 0) return;
  const payload = JSON.stringify(event);
  for (const client of wsClients) {
    try {
      client.send(payload);
    } catch {
      wsClients.delete(client);
    }
  }
}

function handleClientMessage(client: WsClient, raw: string): void {
  try {
    const msg = JSON.parse(raw) as {
      type?: string;
      serverId?: string;
      command?: string;
    };
    if (msg.type === 'subscribe_console' && msg.serverId) {
      const lines = serverManager.getConsoleHistory(msg.serverId);
      const reply: WsEvent = {
        type: 'server:console_history',
        serverId: msg.serverId,
        lines,
      };
      client.send(JSON.stringify(reply));
    } else if (msg.type === 'command' && msg.serverId && msg.command) {
      serverManager.sendCommand(msg.serverId, msg.command);
    }
  } catch {
    // Ignore malformed messages
  }
}

serverManager.onEvent(broadcastEvent);
relayClient.setChangeListener((serverId) => serverManager.refreshServer(serverId));
relayClient.initAllFromStore();
startSystemSampler((stats, point) => {
  broadcastEvent({ type: 'system:stats', stats, point });
});
startTelemetryHeartbeat(readCoreVersion);

// Probe system Java on startup (non-blocking)
void detectSystemJava();

function buildInternalStatusPayload() {
  const stats = getSystemStats();
  const servers = serverManager.listServerViews().map((s) => ({
    id: s.id,
    name: s.name,
    status: s.status,
    playersOnline: s.playersOnline,
    playersMax: s.playersMax,
    memoryMb: s.memoryMb,
    memoryUsedMb: s.memoryUsedMb,
    startedAt: s.startedAt,
  }));
  return {
    ok: true,
    cpuPercent: stats.cpuPercent,
    memUsedMb: stats.memUsedMb,
    memTotalMb: stats.memTotalMb,
    servers,
  };
}

async function startServer(): Promise<void> {
  const bunGlobal = (
    globalThis as unknown as {
      Bun?: {
        serve: (opts: {
          hostname: string;
          port: number;
          fetch: (
            req: Request,
            server: {
              upgrade: (req: Request) => boolean;
              requestIP?: (req: Request) => { address: string } | null;
            }
          ) => Response | Promise<Response> | undefined;
          websocket: {
            open: (ws: WsClient) => void;
            close: (ws: WsClient) => void;
            message: (ws: WsClient, message: string | Uint8Array) => void;
          };
        }) => unknown;
      };
    }
  ).Bun;

  if (bunGlobal) {
    bunGlobal.serve({
      hostname: HOST,
      port: PORT,
      fetch(req, server) {
        const clientIp = server.requestIP?.(req)?.address;
        const url = new URL(req.url);
        if (req.method === 'GET' && url.pathname === '/api/internal/status') {
          if (!isLoopbackIp(clientIp)) {
            return new Response('Forbidden', { status: 403 });
          }
          return new Response(JSON.stringify(buildInternalStatusPayload()), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          });
        }
        if (req.method === 'POST' && url.pathname === '/api/internal/shutdown') {
          if (!isLoopbackIp(clientIp)) {
            return new Response('Forbidden', { status: 403 });
          }
          setTimeout(() => void shutdown('LOOPBACK_API'), 80);
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (!isLanAccessAllowed() && !isLoopbackIp(clientIp)) {
          return new Response(
            'MCSOA Dashboard LAN access is disabled on this device. Enable "Allow LAN Dashboard Access" in MCSOA -> Access.',
            { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
          );
        }
        if (url.pathname === '/ws') {
          if (server.upgrade(req)) {
            return undefined;
          }
          return new Response('WebSocket upgrade failed', { status: 400 });
        }
        return app.fetch(req);
      },
      websocket: {
        open(ws) {
          wsClients.add(ws);
          const stats = getSystemStats();
          ws.send(
            JSON.stringify({
              type: 'system:stats',
              stats,
              point: {
                ts: Date.now(),
                cpuPercent: stats.cpuPercent,
                memPercent:
                  stats.memTotalMb > 0
                    ? Math.round((stats.memUsedMb / stats.memTotalMb) * 100)
                    : 0,
                memUsedMb: stats.memUsedMb,
                diskPercent:
                  stats.diskTotalGb > 0
                    ? Math.round((stats.diskUsedGb / stats.diskTotalGb) * 100)
                    : 0,
                diskUsedGb: stats.diskUsedGb,
                gpuPercent: stats.gpuPercent,
                cpuTempC: stats.cpuTempC,
              },
            })
          );
        },
        close(ws) {
          wsClients.delete(ws);
        },
        message(ws, message) {
          const text =
            typeof message === 'string'
              ? message
              : new TextDecoder().decode(message);
          handleClientMessage(ws, text);
        },
      },
    });
  } else {
    const { serve } = await import('@hono/node-server');
    const { WebSocketServer } = await import('ws');

    const httpServer = serve({
      fetch: (req, env) => {
        const incoming = (env as { incoming?: { socket?: { remoteAddress?: string } } })?.incoming;
        const clientIp = incoming?.socket?.remoteAddress;
        const url = new URL(req.url);
        if (req.method === 'GET' && url.pathname === '/api/internal/status') {
          if (!isLoopbackIp(clientIp)) {
            return new Response('Forbidden', { status: 403 });
          }
          return new Response(JSON.stringify(buildInternalStatusPayload()), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          });
        }
        if (req.method === 'POST' && url.pathname === '/api/internal/shutdown') {
          if (!isLoopbackIp(clientIp)) {
            return new Response('Forbidden', { status: 403 });
          }
          setTimeout(() => void shutdown('LOOPBACK_API'), 80);
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (!isLanAccessAllowed() && !isLoopbackIp(clientIp)) {
          return new Response(
            'MCSOA Dashboard LAN access is disabled on this device. Enable "Allow LAN Dashboard Access" in MCSOA -> Access.',
            { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
          );
        }
        return app.fetch(req, env);
      },
      hostname: HOST,
      port: PORT,
    });

    const wss = new WebSocketServer({
      server: httpServer as unknown as import('node:http').Server,
      path: '/ws',
    });

    wss.on('connection', (ws, req) => {
      if (!isLanAccessAllowed() && !isLoopbackIp(req.socket.remoteAddress)) {
        ws.close(4003, 'LAN dashboard access is disabled');
        return;
      }
      const client: WsClient = {
        send: (data: string) => {
          if (ws.readyState === ws.OPEN) {
            ws.send(data);
          }
        },
      };
      wsClients.add(client);
      client.send(JSON.stringify({ type: 'system:stats', stats: getSystemStats() }));

      ws.on('message', (data) => {
        handleClientMessage(client, data.toString('utf-8'));
      });
      ws.on('close', () => {
        wsClients.delete(client);
      });
    });
  }

  const lanIp = detectLanIp();
  console.log(`\n========================================`);
  console.log(`  MCSOA — Minecraft Server On Anything (${getRuntimeLabel()})`);
  console.log(`  Local:   http://localhost:${PORT}`);
  console.log(`  Network: http://${lanIp}:${PORT}`);
  console.log(`========================================\n`);
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[MCSOA] Received ${signal}, stopping running Minecraft servers...`);
  relayClient.disconnectAll();
  await serverManager.stopAll();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

void startServer();
