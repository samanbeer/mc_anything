import type {
  AuthUser,
  BackupInfo,
  ConsoleLine,
  ContentHit,
  FileEntry,
  InstalledContentItem,
  LogFileInfo,
  PlayersData,
  ServerOptionsResponse,
  ServerView,
  SoftwareId,
  SoftwareInfo,
  SoftwareVersion,
  StorageBreakdown,
  SystemStats,
  TelemetryResponse,
  TunnelInfo,
  WorldsData,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  // System & Task Manager
  getSystem: () => request<SystemStats>('/api/system'),
  getTelemetry: () => request<TelemetryResponse>('/api/system/telemetry'),

  // Auth / Access
  getAuthStatus: () =>
    request<{
      enabled: boolean;
      hasUsers: boolean;
      authenticated: boolean;
      user: AuthUser | null;
    }>('/api/auth/status'),
  login: (username: string, password: string) =>
    request<{ ok: boolean; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  listUsers: () =>
    request<{
      enabled: boolean;
      allowLanAccess: boolean;
      isMobile: boolean;
      lanIp: string;
      users: AuthUser[];
    }>('/api/auth/users'),
  toggleLanAccess: (allowLanAccess: boolean) =>
    request<{ allowLanAccess: boolean; enabled: boolean }>('/api/auth/lan', {
      method: 'PATCH',
      body: JSON.stringify({ allowLanAccess }),
    }),
  createUser: (username: string, password: string, role: AuthUser['role']) =>
    request<{ user: AuthUser }>('/api/auth/users', {
      method: 'POST',
      body: JSON.stringify({ username, password, role }),
    }),
  deleteUser: (id: string) =>
    request<{ ok: boolean; enabled: boolean }>(`/api/auth/users/${id}`, {
      method: 'DELETE',
    }),
  toggleAuth: (enabled: boolean) =>
    request<{ enabled: boolean }>('/api/auth/toggle', {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),

  // Servers
  listServers: () =>
    request<{ servers: ServerView[] }>('/api/servers').then((r) => r.servers),
  createServer: (payload: {
    name: string;
    software: SoftwareId;
    version: string;
    memoryMb?: number;
    port?: number;
    bedrockCrossplay?: boolean;
  }) =>
    request<{ server: ServerView }>('/api/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }).then((r) => r.server),
  acceptEula: (id: string) =>
    request<{ ok: boolean; server: ServerView }>(`/api/servers/${id}/eula`, {
      method: 'POST',
    }).then((r) => r.server),
  updateServer: (
    id: string,
    patch: { name?: string; autoUpdate?: 'ask' | 'auto' | 'off' }
  ) =>
    request<{ server: ServerView }>(`/api/servers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }).then((r) => r.server),
  deleteServer: (id: string) =>
    request<{ ok: boolean }>(`/api/servers/${id}`, { method: 'DELETE' }),
  startServer: (id: string) =>
    request<{ server: ServerView }>(`/api/servers/${id}/start`, {
      method: 'POST',
    }).then((r) => r.server),
  stopServer: (id: string) =>
    request<{ server: ServerView }>(`/api/servers/${id}/stop`, {
      method: 'POST',
    }).then((r) => r.server),
  restartServer: (id: string) =>
    request<{ server: ServerView }>(`/api/servers/${id}/restart`, {
      method: 'POST',
    }).then((r) => r.server),
  sendCommand: (id: string, command: string) =>
    request<{ ok: boolean }>(`/api/servers/${id}/command`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),
  getConsole: (id: string) =>
    request<{ lines: ConsoleLine[] }>(`/api/servers/${id}/console`).then(
      (r) => r.lines
    ),
  clearConsole: (id: string) =>
    request<{ ok: boolean }>(`/api/servers/${id}/console`, {
      method: 'DELETE',
    }),

  // Software
  listSoftware: () =>
    request<{ software: SoftwareInfo[] }>('/api/software').then(
      (r) => r.software
    ),
  listSoftwareVersions: (software: SoftwareId, snapshots = false) =>
    request<{ versions: SoftwareVersion[] }>(
      `/api/software/${software}/versions?snapshots=${snapshots}`
    ).then((r) => r.versions),
  installSoftware: (
    id: string,
    software: SoftwareId,
    version: string,
    reinstall = false
  ) =>
    request<{ server: ServerView }>(`/api/servers/${id}/software`, {
      method: 'POST',
      body: JSON.stringify({ software, version, reinstall }),
    }).then((r) => r.server),

  // Options
  getOptions: (id: string) =>
    request<ServerOptionsResponse>(`/api/servers/${id}/options`),
  saveOptions: (
    id: string,
    payload: {
      properties?: Record<string, string>;
      jvm?: {
        memoryMb?: number;
        jvmArgs?: string;
        port?: number;
        autoUpdate?: 'ask' | 'auto' | 'off';
      };
    }
  ) =>
    request<ServerOptionsResponse>(`/api/servers/${id}/options`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  optimizeChunks: (id: string) =>
    request<
      ServerOptionsResponse & {
        ok: boolean;
        applied: {
          workerThreads: number;
          ioThreads: number;
          paperPatched: boolean;
        };
      }
    >(`/api/servers/${id}/options/optimize-chunks`, { method: 'POST' }),

  // Logs
  listLogs: (id: string) =>
    request<{ files: LogFileInfo[] }>(`/api/servers/${id}/logs`).then(
      (r) => r.files
    ),
  readLog: (id: string, filename: string) =>
    request<{ filename: string; content: string }>(
      `/api/servers/${id}/logs/${encodeURIComponent(filename)}`
    ),

  // Players
  getPlayers: (id: string) => request<PlayersData>(`/api/servers/${id}/players`),
  addPlayer: (
    id: string,
    list: 'whitelist' | 'ops' | 'banned-players' | 'banned-ips',
    target: string,
    reason?: string
  ) =>
    request<{ ok: boolean }>(`/api/servers/${id}/players/${list}`, {
      method: 'POST',
      body: JSON.stringify({ target, reason }),
    }),
  removePlayer: (
    id: string,
    list: 'whitelist' | 'ops' | 'banned-players' | 'banned-ips',
    target: string
  ) =>
    request<{ ok: boolean }>(
      `/api/servers/${id}/players/${list}/${encodeURIComponent(target)}`,
      { method: 'DELETE' }
    ),
  kickPlayer: (id: string, name: string, reason?: string) =>
    request<{ ok: boolean }>(`/api/servers/${id}/players/kick`, {
      method: 'POST',
      body: JSON.stringify({ name, reason }),
    }),

  // Files
  listFiles: (id: string, dirPath = '') =>
    request<{ path: string; entries: FileEntry[] }>(
      `/api/servers/${id}/files?path=${encodeURIComponent(dirPath)}`
    ),
  readFileContent: (id: string, filePath: string) =>
    request<{ path: string; content: string; size: number }>(
      `/api/servers/${id}/files/content?path=${encodeURIComponent(filePath)}`
    ),
  saveFileContent: (id: string, filePath: string, content: string) =>
    request<{ ok: boolean }>(`/api/servers/${id}/files/content`, {
      method: 'PUT',
      body: JSON.stringify({ path: filePath, content }),
    }),
  mkdir: (id: string, dirPath: string) =>
    request<{ ok: boolean }>(`/api/servers/${id}/files/mkdir`, {
      method: 'POST',
      body: JSON.stringify({ path: dirPath }),
    }),
  deleteFile: (id: string, targetPath: string) =>
    request<{ ok: boolean }>(
      `/api/servers/${id}/files?path=${encodeURIComponent(targetPath)}`,
      { method: 'DELETE' }
    ),
  uploadFile: async (id: string, dir: string, file: File) => {
    const fd = new FormData();
    fd.append('dir', dir);
    fd.append('file', file);
    const res = await fetch(`/api/servers/${id}/files/upload`, {
      method: 'POST',
      credentials: 'same-origin',
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
    return data as { ok: boolean; path: string };
  },

  // Worlds
  getWorlds: (id: string) => request<WorldsData>(`/api/servers/${id}/worlds`),
  regenerateWorld: (id: string, seed: string, levelType: string) =>
    request<{ ok: boolean }>(`/api/servers/${id}/worlds/regenerate`, {
      method: 'POST',
      body: JSON.stringify({ seed, levelType }),
    }),
  deleteWorld: (id: string, worldName: string) =>
    request<{ ok: boolean }>(
      `/api/servers/${id}/worlds/${encodeURIComponent(worldName)}`,
      { method: 'DELETE' }
    ),
  uploadWorld: async (id: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`/api/servers/${id}/worlds/upload`, {
      method: 'POST',
      credentials: 'same-origin',
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
    return data as { ok: boolean; world: string };
  },

  // Content (Modrinth + CurseForge + Modpacks)
  getInstalledContent: (id: string) =>
    request<{
      supported: boolean;
      folder: string | null;
      loader: string | null;
      defaultKind: 'plugin' | 'mod';
      hasCurseForgeKey: boolean;
      items: InstalledContentItem[];
      message?: string;
    }>(`/api/servers/${id}/content/installed`),
  saveCurseForgeKey: (id: string, curseforgeApiKey: string) =>
    request<{ ok: boolean; hasCurseForgeKey: boolean }>(
      `/api/servers/${id}/content/settings`,
      { method: 'PUT', body: JSON.stringify({ curseforgeApiKey }) }
    ),
  searchContent: (
    id: string,
    q: string,
    source: 'modrinth' | 'curseforge' = 'modrinth',
    kind?: 'plugin' | 'mod' | 'modpack',
    category?: string
  ) => {
    const params = new URLSearchParams({ q, source });
    if (kind) params.set('kind', kind);
    if (category && category !== 'all') params.set('category', category);
    return request<{
      source: 'modrinth' | 'curseforge';
      kind: 'plugin' | 'mod' | 'modpack';
      versionFallback?: boolean;
      needsApiKey?: boolean;
      message?: string;
      hits: ContentHit[];
    }>(`/api/servers/${id}/content/search?${params.toString()}`);
  },
  installContent: (
    id: string,
    projectId: string,
    source: 'modrinth' | 'curseforge' = 'modrinth',
    kind?: 'plugin' | 'mod' | 'modpack',
    autoSetupLoader = true
  ) =>
    request<{
      ok: boolean;
      filename: string;
      version: string;
      note?: string;
      installedFiles?: number;
      disabledClientMods?: number;
      detectedSoftware?: SoftwareId | null;
      detectedVersion?: string | null;
      server?: ServerView;
    }>(`/api/servers/${id}/content/install`, {
      method: 'POST',
      body: JSON.stringify({ projectId, source, kind, autoSetupLoader }),
    }),
  uploadModpackZip: async (id: string, file: File, autoSetupLoader = true) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('autoSetupLoader', String(autoSetupLoader));
    const res = await fetch(`/api/servers/${id}/content/upload-modpack`, {
      method: 'POST',
      credentials: 'same-origin',
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok)
      throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
    return data as {
      ok: boolean;
      filename: string;
      format: string;
      installedFiles: number;
      disabledClientMods?: number;
      detectedSoftware?: SoftwareId | null;
      detectedVersion?: string | null;
      server?: ServerView;
      note?: string;
    };
  },
  uploadJar: async (id: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`/api/servers/${id}/content/upload-jar`, {
      method: 'POST',
      credentials: 'same-origin',
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok)
      throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
    return data as { ok: boolean; filename: string };
  },
  toggleContent: (id: string, filename: string) =>
    request<{ ok: boolean; filename: string; enabled: boolean }>(
      `/api/servers/${id}/content/${encodeURIComponent(filename)}/toggle`,
      { method: 'POST' }
    ),
  deleteContent: (id: string, filename: string) =>
    request<{ ok: boolean }>(
      `/api/servers/${id}/content/${encodeURIComponent(filename)}`,
      { method: 'DELETE' }
    ),

  // Backups
  listBackups: (id: string) =>
    request<{ backups: BackupInfo[] }>(`/api/servers/${id}/backups`).then(
      (r) => r.backups
    ),
  createBackup: (id: string, label?: string) =>
    request<{ backup: BackupInfo }>(`/api/servers/${id}/backups`, {
      method: 'POST',
      body: JSON.stringify({ label }),
    }).then((r) => r.backup),
  restoreBackup: (id: string, filename: string) =>
    request<{ ok: boolean }>(
      `/api/servers/${id}/backups/${encodeURIComponent(filename)}/restore`,
      { method: 'POST' }
    ),
  deleteBackup: (id: string, filename: string) =>
    request<{ ok: boolean }>(
      `/api/servers/${id}/backups/${encodeURIComponent(filename)}`,
      { method: 'DELETE' }
    ),

  // Tunnels (MCSOA Cloud *.mcsoa.party)
  getTunnel: (id: string) => request<TunnelInfo>(`/api/servers/${id}/tunnel`),
  saveTunnel: (
    id: string,
    payload: { enabled: boolean; subdomain?: string; relayHost?: string }
  ) =>
    request<TunnelInfo & { server?: ServerView }>(`/api/servers/${id}/tunnel`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Anonymous Usage Telemetry (opt-out)
  getTelemetrySettings: () =>
    request<{ enabled: boolean }>('/api/system/telemetry-settings'),
  setTelemetryEnabled: (enabled: boolean) =>
    request<{ enabled: boolean }>('/api/system/telemetry-settings', {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),

  // Storage Manager
  getStorageBreakdown: () => request<StorageBreakdown>('/api/system/storage'),
  deleteJavaRuntime: (name: string) =>
    request<{ ok: boolean }>(
      `/api/system/storage/runtime/${encodeURIComponent(name)}`,
      { method: 'DELETE' }
    ),
  deleteStorageBackup: (serverId: string, filename: string) =>
    request<{ ok: boolean }>(
      `/api/system/storage/backup/${encodeURIComponent(serverId)}/${encodeURIComponent(filename)}`,
      { method: 'DELETE' }
    ),
  clearBackendCache: () =>
    request<{ ok: boolean; freedBytes: number }>('/api/system/storage/clear-cache', {
      method: 'POST',
    }),
};

export function getWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}
