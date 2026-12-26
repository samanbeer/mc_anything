import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_RELAY_HOST } from './relayClient.js';
import { serverManager } from './serverManager.js';
import { DATA_DIR, ensureDataDirs } from './store.js';

const TELEMETRY_SETTINGS_FILE = path.join(DATA_DIR, 'telemetry.json');
const HEARTBEAT_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
const INITIAL_DELAY_MS = 15 * 1000; // 15 seconds after startup

interface TelemetryConfig {
  enabled: boolean;
  installId: string;
}

let cachedConfig: TelemetryConfig | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let initialTimer: NodeJS.Timeout | null = null;
let versionGetter: () => string = () => 'dev';

function loadTelemetryConfig(): TelemetryConfig {
  if (cachedConfig) return cachedConfig;
  ensureDataDirs();
  try {
    if (fs.existsSync(TELEMETRY_SETTINGS_FILE)) {
      const parsed = JSON.parse(
        fs.readFileSync(TELEMETRY_SETTINGS_FILE, 'utf8')
      ) as Partial<TelemetryConfig>;
      if (parsed && typeof parsed.installId === 'string' && parsed.installId.length >= 8) {
        cachedConfig = {
          enabled: parsed.enabled !== false,
          installId: parsed.installId,
        };
        return cachedConfig;
      }
    }
  } catch {
    // Regenerate on corruption
  }

  cachedConfig = {
    enabled: true,
    installId: crypto.randomUUID(),
  };
  saveTelemetryConfig(cachedConfig);
  return cachedConfig;
}

function saveTelemetryConfig(cfg: TelemetryConfig): void {
  ensureDataDirs();
  try {
    const tmp = `${TELEMETRY_SETTINGS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
    fs.renameSync(tmp, TELEMETRY_SETTINGS_FILE);
  } catch {
    // ignore disk errors
  }
}

export function isTelemetryEnabled(): boolean {
  if (process.env.MCSOA_TELEMETRY === '0' || process.env.MCSOA_TELEMETRY === 'false') {
    return false;
  }
  return loadTelemetryConfig().enabled;
}

export function setTelemetryEnabled(enabled: boolean): boolean {
  const cfg = loadTelemetryConfig();
  cfg.enabled = Boolean(enabled);
  saveTelemetryConfig(cfg);
  if (cfg.enabled) {
    void sendHeartbeatNow();
  }
  return cfg.enabled;
}

function detectPlatformLabel(): string {
  if (process.env.MCSOA_IOS_JVM_BRIDGE === '1') return 'ios';
  if (process.env.MCSOA_MOBILE === '1') {
    if (process.env.PROOT_TMP_DIR || process.env.PROOT_NO_SECCOMP) {
      return 'android-proot';
    }
    return 'android-root';
  }
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'linux') {
    if (process.env.TERMUX_VERSION || fs.existsSync('/data/data/com.termux')) {
      return 'android-termux';
    }
    return 'linux';
  }
  return process.platform;
}

function getHeartbeatUrl(): string {
  const custom = process.env.MCSOA_HEARTBEAT_URL?.trim();
  if (custom) return custom;
  const host = DEFAULT_RELAY_HOST.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return `http://${host}/heartbeat`;
}

export async function sendHeartbeatNow(): Promise<void> {
  if (!isTelemetryEnabled()) return;
  const cfg = loadTelemetryConfig();

  const servers = serverManager.listServerViews();
  let serversRunning = 0;
  let playersOnline = 0;
  for (const s of servers) {
    if (s.status === 'online' || s.status === 'starting') {
      serversRunning++;
      playersOnline += s.playersOnline ?? 0;
    }
  }

  const payload = {
    id: cfg.installId,
    platform: detectPlatformLabel(),
    arch: process.arch,
    version: versionGetter(),
    serversTotal: servers.length,
    serversRunning,
    playersOnline,
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    await fetch(getHeartbeatUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch {
    // Silent failure — never disrupt offline/LAN users
  } finally {
    clearTimeout(timeout);
  }
}

export function startTelemetryHeartbeat(getVersion: () => string): void {
  versionGetter = getVersion;
  loadTelemetryConfig();
  if (initialTimer) clearTimeout(initialTimer);
  if (heartbeatTimer) clearInterval(heartbeatTimer);

  initialTimer = setTimeout(() => {
    void sendHeartbeatNow();
  }, INITIAL_DELAY_MS);
  initialTimer.unref?.();

  heartbeatTimer = setInterval(() => {
    void sendHeartbeatNow();
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref?.();
}
