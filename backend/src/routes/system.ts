import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { serverManager } from '../serverManager.js';
import { DATA_DIR, RUNTIMES_DIR, getServerDir, store } from '../store.js';
import {
  getDeviceSpecs,
  getSystemStats,
  getTelemetryHistory,
} from '../system.js';
import { isTelemetryEnabled, setTelemetryEnabled } from '../telemetry.js';

export const systemRoutes = new Hono();

function dirSizeBytes(targetPath: string): number {
  if (!fs.existsSync(targetPath)) return 0;
  let total = 0;
  const stack = [targetPath];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(cur);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isFile()) {
      total += stat.size;
    } else if (stat.isDirectory()) {
      try {
        for (const entry of fs.readdirSync(cur)) {
          stack.push(path.join(cur, entry));
        }
      } catch {
        // ignore unreadable directories
      }
    }
  }
  return total;
}

function listTempCacheTargets(): string[] {
  const targets: string[] = [];
  const topCandidates = ['tmp', 'cache', '.cache'];
  for (const name of topCandidates) {
    const p = path.join(DATA_DIR, name);
    if (fs.existsSync(p)) targets.push(p);
  }
  if (fs.existsSync(RUNTIMES_DIR)) {
    try {
      for (const entry of fs.readdirSync(RUNTIMES_DIR)) {
        if (entry.endsWith('.part') || entry.endsWith('.tmp') || entry.endsWith('.tar.gz') || entry.endsWith('.zip')) {
          targets.push(path.join(RUNTIMES_DIR, entry));
        }
      }
    } catch {
      // ignore
    }
  }
  for (const srv of store.list()) {
    const srvDir = getServerDir(srv.id);
    if (!fs.existsSync(srvDir)) continue;
    try {
      for (const entry of fs.readdirSync(srvDir)) {
        if (
          entry.endsWith('.part') ||
          entry.endsWith('.tmp') ||
          entry.startsWith('.mcsoa-tmp') ||
          entry === '.modpack-extract'
        ) {
          targets.push(path.join(srvDir, entry));
        }
      }
    } catch {
      // ignore
    }
  }
  return targets;
}

systemRoutes.get('/', (c) => {
  return c.json(getSystemStats());
});

systemRoutes.get('/telemetry', (c) => {
  return c.json({
    specs: getDeviceSpecs(),
    stats: getSystemStats(),
    history: getTelemetryHistory(),
    tps: serverManager.getAllTpsHistories(),
  });
});

systemRoutes.get('/telemetry-settings', (c) => {
  return c.json({ enabled: isTelemetryEnabled() });
});

systemRoutes.put('/telemetry-settings', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };
  const enabled = setTelemetryEnabled(Boolean(body.enabled));
  return c.json({ enabled });
});

let cachedStoragePayload: Record<string, unknown> | null = null;
let cachedStorageAt = 0;
const STORAGE_CACHE_TTL_MS = 25_000;

function invalidateStorageCache(): void {
  cachedStoragePayload = null;
  cachedStorageAt = 0;
}

systemRoutes.get('/storage', (c) => {
  const force = c.req.query('refresh') === '1';
  if (!force && cachedStoragePayload && Date.now() - cachedStorageAt < STORAGE_CACHE_TTL_MS) {
    return c.json(cachedStoragePayload);
  }
  const serverViews = serverManager.listServerViews();
  const serverNameById = new Map(serverViews.map((s) => [s.id, s.name]));

  // 1. Java runtimes
  const runtimes: Array<{
    name: string;
    label: string;
    bytes: number;
    inUseBy: string[];
    runningBy: string[];
  }> = [];
  if (fs.existsSync(RUNTIMES_DIR)) {
    for (const entry of fs.readdirSync(RUNTIMES_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(RUNTIMES_DIR, entry.name);
      const bytes = dirSizeBytes(full);
      const match = entry.name.match(/java-(\d+)/i);
      const major = match ? Number(match[1]) : null;
      const inUseBy = major
        ? serverViews.filter((s) => s.requiredJava === major).map((s) => s.name)
        : [];
      const runningBy = major
        ? serverViews
            .filter(
              (s) =>
                s.requiredJava === major &&
                (s.status === 'online' || s.status === 'starting' || s.status === 'installing')
            )
            .map((s) => s.name)
        : [];
      runtimes.push({
        name: entry.name,
        label: major ? `Java ${major}` : entry.name,
        bytes,
        inUseBy,
        runningBy,
      });
    }
  }
  runtimes.sort((a, b) => b.bytes - a.bytes);

  // 2. Minecraft servers
  const servers = serverViews
    .map((s) => ({
      id: s.id,
      name: s.name,
      software: s.software,
      version: s.version,
      status: s.status,
      bytes: dirSizeBytes(getServerDir(s.id)),
    }))
    .sort((a, b) => b.bytes - a.bytes);

  // 3. Backups
  const backups: Array<{
    serverId: string;
    serverName: string;
    filename: string;
    bytes: number;
    createdAt: string;
  }> = [];
  const backupsRoot = path.join(DATA_DIR, 'backups');
  if (fs.existsSync(backupsRoot)) {
    for (const srvEntry of fs.readdirSync(backupsRoot, { withFileTypes: true })) {
      if (!srvEntry.isDirectory()) continue;
      const srvBackupDir = path.join(backupsRoot, srvEntry.name);
      for (const f of fs.readdirSync(srvBackupDir, { withFileTypes: true })) {
        if (!f.isFile()) continue;
        try {
          const st = fs.statSync(path.join(srvBackupDir, f.name));
          backups.push({
            serverId: srvEntry.name,
            serverName: serverNameById.get(srvEntry.name) ?? srvEntry.name,
            filename: f.name,
            bytes: st.size,
            createdAt: st.mtime.toISOString(),
          });
        } catch {
          // ignore
        }
      }
    }
  }
  backups.sort((a, b) => b.bytes - a.bytes);

  // 4. Temp / Cache inside DATA_DIR
  let cacheBytes = 0;
  for (const t of listTempCacheTargets()) {
    cacheBytes += dirSizeBytes(t);
  }

  const runtimesBytes = runtimes.reduce((acc, r) => acc + r.bytes, 0);
  const serversBytes = servers.reduce((acc, s) => acc + s.bytes, 0);
  const backupsBytes = backups.reduce((acc, b) => acc + b.bytes, 0);

  const payload = {
    runtimes,
    servers,
    backups,
    runtimesBytes,
    serversBytes,
    backupsBytes,
    cacheBytes,
    totalDataBytes: runtimesBytes + serversBytes + backupsBytes + cacheBytes,
  };
  cachedStoragePayload = payload;
  cachedStorageAt = Date.now();
  return c.json(payload);
});

systemRoutes.delete('/storage/runtime/:name', (c) => {
  const name = c.req.param('name');
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) {
    return c.json({ error: 'Invalid runtime name' }, 400);
  }
  const target = path.resolve(RUNTIMES_DIR, name);
  if (!target.startsWith(path.resolve(RUNTIMES_DIR))) {
    return c.json({ error: 'Forbidden path' }, 403);
  }
  if (!fs.existsSync(target)) {
    return c.json({ error: 'Runtime not found' }, 404);
  }

  const match = name.match(/java-(\d+)/i);
  const major = match ? Number(match[1]) : null;
  if (major) {
    const running = serverManager
      .listServerViews()
      .find(
        (s) =>
          s.requiredJava === major &&
          (s.status === 'online' || s.status === 'starting' || s.status === 'installing')
      );
    if (running) {
      return c.json(
        { error: `Stop "${running.name}" first — it is currently using Java ${major}.` },
        409
      );
    }
  }

  fs.rmSync(target, { recursive: true, force: true });
  invalidateStorageCache();
  return c.json({ ok: true });
});

systemRoutes.delete('/storage/backup/:serverId/:filename', (c) => {
  const serverId = c.req.param('serverId').replace(/[^a-zA-Z0-9_-]/g, '');
  const filename = path.basename(c.req.param('filename'));
  const backupsRoot = path.resolve(DATA_DIR, 'backups');
  const target = path.resolve(backupsRoot, serverId, filename);
  if (!target.startsWith(backupsRoot)) {
    return c.json({ error: 'Forbidden path' }, 403);
  }
  if (!fs.existsSync(target)) {
    return c.json({ error: 'Backup not found' }, 404);
  }
  fs.rmSync(target, { force: true });
  invalidateStorageCache();
  return c.json({ ok: true });
});

systemRoutes.post('/storage/clear-cache', (c) => {
  let freedBytes = 0;
  for (const t of listTempCacheTargets()) {
    freedBytes += dirSizeBytes(t);
    try {
      fs.rmSync(t, { recursive: true, force: true });
    } catch {
      // ignore locked files
    }
  }
  invalidateStorageCache();
  return c.json({ ok: true, freedBytes });
});
