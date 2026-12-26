export type SoftwareId = 'vanilla' | 'paper' | 'fabric' | 'forge';

export type ServerStatus =
  | 'offline'
  | 'installing'
  | 'starting'
  | 'online'
  | 'stopping'
  | 'crashed';

export interface InstallProgress {
  stage: string;
  percent: number;
  message: string;
}

export interface TpsSample {
  ts: number;
  tps: number;
  mspt: number | null;
  players: number;
}

export interface CrashDiagnosis {
  title: string;
  explanation: string;
  suspectFile: string | null;
  action: 'disable_mod' | 'increase_ram' | 'change_port' | 'open_console';
}

export interface ServerView {
  id: string;
  name: string;
  port: number;
  software: SoftwareId;
  version: string;
  jarFile: string | null;
  memoryMb: number;
  jvmArgs: string;
  requiredJava: number;
  autoUpdate: 'ask' | 'auto' | 'off';
  eulaAccepted?: boolean;
  bedrockCrossplay?: boolean;
  createdAt: string;
  status: ServerStatus;
  playersOnline: number;
  playersMax: number;
  playerNames: string[];
  startedAt: number | null;
  pid: number | null;
  javaPath: string | null;
  javaVersion: number | null;
  installProgress: InstallProgress | null;
  lastError: string | null;
  crashDiagnosis?: CrashDiagnosis | null;
  tps: number | null;
  mspt: number | null;
  memoryUsedMb?: number | null;
  address: string;
  lanAddress?: string;
  publicDomain?: string | null;
  bedrockPort?: number | null;
  tunnelStatus?: 'disconnected' | 'connecting' | 'connected' | 'error';
  tunnelError?: string | null;
}

export interface SoftwareInfo {
  id: SoftwareId;
  name: string;
  description: string;
  badge: string;
  supportsPlugins: boolean;
  supportsMods: boolean;
}

export interface SoftwareVersion {
  version: string;
  type: 'release' | 'snapshot' | 'beta';
  releaseTime?: string;
}

export interface DeviceSpecs {
  hostname: string;
  osName: string;
  kernel: string;
  platform: string;
  arch: string;
  runtime: string;
  lanIp: string;
  cpuModel: string;
  cpuCores: number;
  cpuFreqMhz: number | null;
  gpuModel: string | null;
  memTotalMb: number;
  diskTotalGb: number;
  systemJavaVersion: number | null;
}

export interface TelemetryPoint {
  ts: number;
  cpuPercent: number;
  memPercent: number;
  memUsedMb: number;
  diskPercent: number;
  diskUsedGb: number;
  gpuPercent: number | null;
  cpuTempC: number | null;
}

export interface SystemStats {
  hostname: string;
  platform: string;
  arch: string;
  runtime: string;
  lanIp: string;
  cpuPercent: number;
  cpuCores: number;
  memTotalMb: number;
  memUsedMb: number;
  memFreeMb: number;
  diskTotalGb: number;
  diskUsedGb: number;
  diskFreeGb: number;
  gpuPercent: number | null;
  cpuTempC: number | null;
  uptimeSec: number;
  systemJavaVersion: number | null;
}

export interface TelemetryResponse {
  specs: DeviceSpecs;
  stats: SystemStats;
  history: TelemetryPoint[];
  tps: Record<string, TpsSample[]>;
}

export interface ConsoleLine {
  id: number;
  timestamp: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

export interface ServerOptionsResponse {
  properties: Record<string, string>;
  jvm: {
    memoryMb: number;
    jvmArgs: string;
    port: number;
    autoUpdate: 'ask' | 'auto' | 'off';
    requiredJava: number;
  };
}

export interface LogFileInfo {
  name: string;
  size: number;
  modifiedAt: string;
}

export interface PlayerEntry {
  uuid: string;
  name: string;
  level?: number;
  reason?: string;
}

export interface BanIpEntry {
  ip: string;
  reason?: string;
}

export interface PlayersData {
  online: string[];
  whitelist: PlayerEntry[];
  ops: PlayerEntry[];
  bannedPlayers: PlayerEntry[];
  bannedIps: BanIpEntry[];
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: string;
}

export interface WorldInfo {
  name: string;
  dimension: string;
  sizeMb: number;
  modifiedAt: string;
}

export interface WorldsData {
  levelName: string;
  seed: string;
  levelType: string;
  worlds: WorldInfo[];
}

export interface ContentHit {
  projectId: string;
  source: 'modrinth' | 'curseforge';
  kind: 'plugin' | 'mod' | 'modpack';
  slug: string;
  title: string;
  description: string;
  downloads: number;
  iconUrl: string | null;
  author: string;
}

export interface InstalledContentItem {
  filename: string;
  displayName?: string;
  enabled: boolean;
  sizeKb: number;
  modifiedAt: string;
}

export interface BackupInfo {
  filename: string;
  sizeMb: number;
  createdAt: string;
}

export interface AuthUser {
  id?: string;
  sub?: string;
  username: string;
  role: 'admin' | 'operator' | 'viewer';
  createdAt?: string;
}

export interface TunnelInfo {
  enabled: boolean;
  subdomain: string;
  relayHost: string;
  baseDomain: string;
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  publicDomain: string | null;
  error: string | null;
}

export interface StorageRuntimeItem {
  name: string;
  label: string;
  bytes: number;
  inUseBy: string[];
  runningBy: string[];
}

export interface StorageServerItem {
  id: string;
  name: string;
  software: SoftwareId;
  version: string;
  status: ServerStatus;
  bytes: number;
}

export interface StorageBackupItem {
  serverId: string;
  serverName: string;
  filename: string;
  bytes: number;
  createdAt: string;
}

export interface StorageBreakdown {
  runtimes: StorageRuntimeItem[];
  servers: StorageServerItem[];
  backups: StorageBackupItem[];
  runtimesBytes: number;
  serversBytes: number;
  backupsBytes: number;
  cacheBytes: number;
  totalDataBytes: number;
}

export interface AndroidAppInfo {
  appVersion: string;
  appVersionCode: number;
  coreVersion: string;
  mode: string;
  modeLabel: string;
  isRootMode: boolean;
  permissions: {
    notifications: boolean;
    batteryOptimization: boolean;
    installUnknownApps: boolean;
    rootAccess: boolean;
  };
  storage: {
    systemTotalBytes: number;
    systemFreeBytes: number;
    mcsoaTotalBytes: number;
    rootfsBytes: number;
    cacheBytes: number;
    scanning?: boolean;
  };
}

export interface McsoaAndroidBridgeApi {
  isAndroidApp(): boolean;
  getAppInfoJson(): string;
  requestStorageScan?(force: boolean): void;
  requestPermission(type: 'notifications' | 'battery' | 'install_unknown' | 'root'): void;
  switchExecutionMode(): void;
  checkForUpdates(): void;
  showAppLogs(): void;
  restartMcsoa(): void;
  stopMcsoa(): void;
  clearAndroidCache(): string;
}

declare global {
  interface Window {
    McsoaAndroid?: McsoaAndroidBridgeApi;
    __mcsoaOnStorageReady?: (storage: AndroidAppInfo['storage']) => void;
  }
}

export type NavTab =
  | 'servers'
  | 'server'
  | 'console'
  | 'log'
  | 'options'
  | 'software'
  | 'content'
  | 'worlds'
  | 'players'
  | 'access'
  | 'files'
  | 'backups'
  | 'tunnels'
  | 'taskmanager'
  | 'appsettings';

export type WsEvent =
  | { type: 'server:status'; serverId: string; state: Partial<ServerView> }
  | { type: 'server:console'; serverId: string; line: ConsoleLine }
  | { type: 'server:console_history'; serverId: string; lines: ConsoleLine[] }
  | { type: 'server:tps'; serverId: string; sample: TpsSample }
  | { type: 'server:updated'; server: ServerView }
  | { type: 'server:deleted'; serverId: string }
  | { type: 'system:stats'; stats: SystemStats; point: TelemetryPoint };
