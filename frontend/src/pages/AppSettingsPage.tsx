import {
  Archive,
  BatteryCharging,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  FileText,
  HardDrive,
  Loader2,
  Package,
  Power,
  RefreshCw,
  RotateCw,
  Server,
  Shield,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import type { AndroidAppInfo, StorageBreakdown } from '../types';

interface AppSettingsPageProps {
  onServerDeleted: (id: string) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const gb = 1024 * 1024 * 1024;
  const mb = 1024 * 1024;
  const kb = 1024;
  if (bytes >= gb) return `${(bytes / gb).toFixed(2)} GB`;
  if (bytes >= mb) return `${(bytes / mb).toFixed(1)} MB`;
  if (bytes >= kb) return `${Math.round(bytes / kb)} KB`;
  return `${bytes} B`;
}

export function AppSettingsPage({ onServerDeleted }: AppSettingsPageProps) {
  const bridge = typeof window !== 'undefined' ? window.McsoaAndroid : undefined;
  const [appInfo, setAppInfo] = useState<AndroidAppInfo | null>(() => {
    if (!bridge) return null;
    try {
      return JSON.parse(bridge.getAppInfoJson()) as AndroidAppInfo;
    } catch {
      return null;
    }
  });
  const [storage, setStorage] = useState<StorageBreakdown | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [openSection, setOpenSection] = useState<
    'runtimes' | 'servers' | 'backups' | null
  >(null);

  const refreshQuickInfo = useCallback(() => {
    if (!bridge) return;
    try {
      const next = JSON.parse(bridge.getAppInfoJson()) as AndroidAppInfo;
      setAppInfo((prev) => ({
        ...next,
        storage:
          next.storage.mcsoaTotalBytes < 0 && prev && prev.storage.mcsoaTotalBytes >= 0
            ? {
                ...prev.storage,
                systemTotalBytes: next.storage.systemTotalBytes,
                systemFreeBytes: next.storage.systemFreeBytes,
              }
            : next.storage,
      }));
    } catch {
      // ignore
    }
  }, [bridge]);

  const refreshAll = useCallback(async (forceScan = false) => {
    setError(null);
    setLoading(true);
    refreshQuickInfo();
    try {
      bridge?.requestStorageScan?.(forceScan);
      const st = await api.getStorageBreakdown();
      setStorage(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [bridge, refreshQuickInfo]);

  useEffect(() => {
    window.__mcsoaOnStorageReady = (nextStorage) => {
      setAppInfo((prev) => (prev ? { ...prev, storage: nextStorage } : prev));
    };
    void refreshAll(false);
    // On focus (e.g. returning from Android permission settings), only refresh fast metadata (< 3ms)
    const onFocus = () => refreshQuickInfo();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      delete window.__mcsoaOnStorageReady;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [refreshAll, refreshQuickInfo]);

  const handleClearCache = async () => {
    setBusyKey('cache');
    setMessage(null);
    setError(null);
    try {
      let freed = 0;
      const backendRes = await api.clearBackendCache();
      freed += backendRes.freedBytes ?? 0;
      if (bridge) {
        const androidRes = JSON.parse(bridge.clearAndroidCache()) as {
          freedBytes?: number;
        };
        freed += androidRes.freedBytes ?? 0;
      }
      setMessage(`Cache cleared — freed ${formatBytes(freed)}.`);
      await refreshAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteRuntime = async (name: string, label: string) => {
    if (
      !window.confirm(
        `Delete ${label}? If a server needs it later, MCSOA will re-download it automatically.`
      )
    ) {
      return;
    }
    setBusyKey(`rt:${name}`);
    setMessage(null);
    setError(null);
    try {
      await api.deleteJavaRuntime(name);
      setMessage(`Removed ${label}.`);
      await refreshAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteServer = async (id: string, name: string) => {
    if (
      !window.confirm(
        `Permanently delete server "${name}" and all its worlds/files? This cannot be undone.`
      )
    ) {
      return;
    }
    setBusyKey(`srv:${id}`);
    setMessage(null);
    setError(null);
    try {
      await api.deleteServer(id);
      onServerDeleted(id);
      setMessage(`Deleted server "${name}".`);
      await refreshAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteBackup = async (
    serverId: string,
    filename: string
  ) => {
    if (!window.confirm(`Delete backup "${filename}"?`)) return;
    setBusyKey(`bk:${serverId}:${filename}`);
    setMessage(null);
    setError(null);
    try {
      await api.deleteStorageBackup(serverId, filename);
      setMessage(`Deleted backup "${filename}".`);
      await refreshAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const systemTotal = appInfo?.storage.systemTotalBytes ?? 0;
  const systemFree = appInfo?.storage.systemFreeBytes ?? 0;
  const systemUsed = Math.max(0, systemTotal - systemFree);
  const isScanningAndroidStorage =
    Boolean(appInfo) && (appInfo!.storage.mcsoaTotalBytes < 0 || appInfo!.storage.scanning);
  const mcsoaBytes =
    appInfo && appInfo.storage.mcsoaTotalBytes >= 0
      ? appInfo.storage.mcsoaTotalBytes
      : storage?.totalDataBytes ?? 0;
  const otherUsed = Math.max(0, systemUsed - mcsoaBytes);
  const otherPct = systemTotal > 0 ? Math.min(100, (otherUsed / systemTotal) * 100) : 0;
  const mcsoaPct =
    systemTotal > 0
      ? Math.min(100 - otherPct, Math.max(mcsoaBytes > 0 ? 1.5 : 0, (mcsoaBytes / systemTotal) * 100))
      : 0;
  const androidCacheBytes =
    appInfo && appInfo.storage.cacheBytes >= 0 ? appInfo.storage.cacheBytes : 0;
  const totalCacheBytes = androidCacheBytes + (storage?.cacheBytes ?? 0);

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">App Settings</h1>
          {appInfo && (
            <div style={{ fontSize: 13, color: '#6b7280', marginTop: 2, fontWeight: 600 }}>
              App v{appInfo.appVersion} &nbsp;·&nbsp; Core {appInfo.coreVersion}
            </div>
          )}
        </div>
        <button
          type="button"
          className="btn-green"
          onClick={() => void refreshAll(true)}
          disabled={loading}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
          Refresh
        </button>
      </div>

      {error && <div className="alert-error">{error}</div>}
      {message && (
        <div
          style={{
            background: '#ecfdf5',
            border: '1px solid #86efac',
            color: '#166534',
            padding: '10px 14px',
            borderRadius: 8,
            marginBottom: 16,
            fontSize: 13.5,
            fontWeight: 600,
          }}
        >
          {message}
        </div>
      )}

      {/* 1. Storage Manager */}
      <div className="options-section">
        <div className="options-section-title">
          <HardDrive size={18} color="#26b832" />
          Storage Manager
        </div>

        <div className="option-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div className="option-label">Device Storage</div>
              <div className="option-desc">
                {systemTotal > 0
                  ? `${formatBytes(systemUsed)} used of ${formatBytes(systemTotal)} (${formatBytes(systemFree)} free)`
                  : 'Calculating device storage...'}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 18, fontWeight: 800, color: '#26b832' }}>
                {isScanningAndroidStorage ? 'Calculating...' : formatBytes(mcsoaBytes)}
              </div>
              <div style={{ fontSize: 11.5, color: '#6b7280', fontWeight: 600 }}>
                Used by MCSOA
              </div>
            </div>
          </div>

          {systemTotal > 0 && (
            <div>
              <div
                style={{
                  height: 12,
                  borderRadius: 999,
                  background: '#e5e7eb',
                  overflow: 'hidden',
                  display: 'flex',
                }}
              >
                <div
                  style={{
                    width: `${otherPct}%`,
                    background: '#94a3b8',
                    transition: 'width 300ms ease',
                  }}
                  title={`System & other apps: ${formatBytes(otherUsed)}`}
                />
                <div
                  style={{
                    width: `${mcsoaPct}%`,
                    background: '#26b832',
                    transition: 'width 300ms ease',
                  }}
                  title={`MCSOA: ${formatBytes(mcsoaBytes)}`}
                />
              </div>
              <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: 12, color: '#5d6673', flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: '#26b832' }} />
                  MCSOA ({formatBytes(mcsoaBytes)})
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: '#94a3b8' }} />
                  System &amp; Other ({formatBytes(otherUsed)})
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: '#e5e7eb' }} />
                  Free ({formatBytes(systemFree)})
                </span>
              </div>
            </div>
          )}

          {/* Clear Cache Row */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingTop: 12,
              borderTop: '1px solid #e5e7eb',
              flexWrap: 'wrap',
            }}
          >
            <div>
              <div className="option-label" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <Sparkles size={16} color="#0ea5e9" />
                Cache &amp; Temporary Files
              </div>
              <div className="option-desc">
                Downloaded update archives, WebView cache &amp; temp files ({formatBytes(totalCacheBytes)})
              </div>
            </div>
            <button
              type="button"
              className="btn-green"
              style={{ background: '#0ea5e9' }}
              disabled={busyKey === 'cache'}
              onClick={() => void handleClearCache()}
            >
              {busyKey === 'cache' ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
              Clear Cache
            </button>
          </div>
        </div>

        {/* Expandable Category: Java Versions */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
          <div className="option-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
            <button
              type="button"
              onClick={() => setOpenSection(openSection === 'runtimes' ? null : 'runtimes')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'none',
                border: 'none',
                padding: 0,
                width: '100%',
                textAlign: 'left',
                color: 'inherit',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {openSection === 'runtimes' ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                <Cpu size={18} color="#26b832" />
                <div>
                  <div className="option-label">Java Runtimes ({storage?.runtimes.length ?? 0})</div>
                  <div className="option-desc">Installed Java versions — tap to expand &amp; remove unused ones</div>
                </div>
              </div>
              <strong style={{ fontSize: 14, color: '#14171c' }}>
                {formatBytes(storage?.runtimesBytes ?? 0)}
              </strong>
            </button>

            {openSection === 'runtimes' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8, borderTop: '1px solid #e5e7eb' }}>
                {!storage || storage.runtimes.length === 0 ? (
                  <div className="option-desc">No downloaded Java runtimes yet.</div>
                ) : (
                  storage.runtimes.map((rt) => (
                    <div
                      key={rt.name}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 6,
                        background: '#f8fafc',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>
                          {rt.label}{' '}
                          <span style={{ fontWeight: 600, color: '#6b7280', fontSize: 12.5 }}>
                            ({formatBytes(rt.bytes)})
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: '#6b7280' }}>
                          {rt.runningBy.length > 0
                            ? `In use right now by: ${rt.runningBy.join(', ')}`
                            : rt.inUseBy.length > 0
                            ? `Used by: ${rt.inUseBy.join(', ')}`
                            : 'Not used by any server'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-danger"
                        disabled={rt.runningBy.length > 0 || busyKey === `rt:${rt.name}`}
                        onClick={() => void handleDeleteRuntime(rt.name, rt.label)}
                      >
                        {busyKey === `rt:${rt.name}` ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                        Delete
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Expandable Category: Minecraft Servers */}
          <div className="option-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
            <button
              type="button"
              onClick={() => setOpenSection(openSection === 'servers' ? null : 'servers')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'none',
                border: 'none',
                padding: 0,
                width: '100%',
                textAlign: 'left',
                color: 'inherit',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {openSection === 'servers' ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                <Server size={18} color="#26b832" />
                <div>
                  <div className="option-label">Minecraft Servers ({storage?.servers.length ?? 0})</div>
                  <div className="option-desc">Worlds, mods, plugins &amp; server JARs</div>
                </div>
              </div>
              <strong style={{ fontSize: 14, color: '#14171c' }}>
                {formatBytes(storage?.serversBytes ?? 0)}
              </strong>
            </button>

            {openSection === 'servers' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8, borderTop: '1px solid #e5e7eb' }}>
                {!storage || storage.servers.length === 0 ? (
                  <div className="option-desc">No servers created yet.</div>
                ) : (
                  storage.servers.map((srv) => {
                    const active = srv.status === 'online' || srv.status === 'starting' || srv.status === 'installing';
                    return (
                      <div
                        key={srv.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '8px 10px',
                          borderRadius: 6,
                          background: '#f8fafc',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 14 }}>
                            {srv.name}{' '}
                            <span style={{ fontWeight: 600, color: '#6b7280', fontSize: 12.5 }}>
                              ({formatBytes(srv.bytes)})
                            </span>
                          </div>
                          <div style={{ fontSize: 12, color: '#6b7280' }}>
                            {srv.software} {srv.version} · {active ? 'Running (stop before deleting)' : srv.status}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn-danger"
                          disabled={active || busyKey === `srv:${srv.id}`}
                          onClick={() => void handleDeleteServer(srv.id, srv.name)}
                        >
                          {busyKey === `srv:${srv.id}` ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                          Delete
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Expandable Category: Backups */}
          <div className="option-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
            <button
              type="button"
              onClick={() => setOpenSection(openSection === 'backups' ? null : 'backups')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'none',
                border: 'none',
                padding: 0,
                width: '100%',
                textAlign: 'left',
                color: 'inherit',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {openSection === 'backups' ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                <Archive size={18} color="#26b832" />
                <div>
                  <div className="option-label">Backups ({storage?.backups.length ?? 0})</div>
                  <div className="option-desc">Saved server archive snapshots</div>
                </div>
              </div>
              <strong style={{ fontSize: 14, color: '#14171c' }}>
                {formatBytes(storage?.backupsBytes ?? 0)}
              </strong>
            </button>

            {openSection === 'backups' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8, borderTop: '1px solid #e5e7eb' }}>
                {!storage || storage.backups.length === 0 ? (
                  <div className="option-desc">No backups stored.</div>
                ) : (
                  storage.backups.map((bk) => {
                    const key = `bk:${bk.serverId}:${bk.filename}`;
                    return (
                      <div
                        key={key}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '8px 10px',
                          borderRadius: 6,
                          background: '#f8fafc',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {bk.filename}
                          </div>
                          <div style={{ fontSize: 12, color: '#6b7280' }}>
                            {bk.serverName} · {formatBytes(bk.bytes)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn-danger"
                          disabled={busyKey === key}
                          onClick={() => void handleDeleteBackup(bk.serverId, bk.filename)}
                        >
                          {busyKey === key ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                          Delete
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Read-only System Runtime (Debian + Bun) */}
          {appInfo && (
            <div className="option-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Package size={18} color="#6b7280" />
                <div>
                  <div className="option-label">Debian Rootfs &amp; Bun Runtime</div>
                  <div className="option-desc">Core Linux environment required by MCSOA (read-only)</div>
                </div>
              </div>
              <strong style={{ fontSize: 14, color: '#5d6673' }}>
                {appInfo.storage.rootfsBytes >= 0 ? formatBytes(appInfo.storage.rootfsBytes) : 'Calculating...'}
              </strong>
            </div>
          )}
        </div>
      </div>

      {/* 2. Android Permissions */}
      {appInfo && bridge && (
        <div className="options-section">
          <div className="options-section-title">
            <Shield size={18} color="#26b832" />
            Permissions
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <PermissionRow
              icon={<Bell size={18} color={appInfo.permissions.notifications ? '#26b832' : '#e69100'} />}
              title="Notifications"
              desc="Shows live server status (CPU, RAM, players & uptime) in the status bar."
              granted={appInfo.permissions.notifications}
              onGrant={() => bridge.requestPermission('notifications')}
            />
            <PermissionRow
              icon={<BatteryCharging size={18} color={appInfo.permissions.batteryOptimization ? '#26b832' : '#e69100'} />}
              title="Battery Optimization"
              desc="Prevents Android from sleeping or killing your Minecraft server in the background."
              granted={appInfo.permissions.batteryOptimization}
              onGrant={() => bridge.requestPermission('battery')}
            />
            <PermissionRow
              icon={<Download size={18} color={appInfo.permissions.installUnknownApps ? '#26b832' : '#e69100'} />}
              title="Install Unknown Apps"
              desc="Allows MCSOA to install native APK self-updates seamlessly."
              granted={appInfo.permissions.installUnknownApps}
              onGrant={() => bridge.requestPermission('install_unknown')}
            />
            {appInfo.isRootMode && (
              <PermissionRow
                icon={<ShieldAlert size={18} color={appInfo.permissions.rootAccess ? '#26b832' : '#e5242b'} />}
                title="Root Access (su)"
                desc="Required for Root Chroot mode (grant in Magisk / KernelSU / APatch)."
                granted={appInfo.permissions.rootAccess}
                onGrant={() => bridge.requestPermission('root')}
              />
            )}
          </div>
        </div>
      )}

      {/* 3. Updates, Runtime & Controls */}
      {appInfo && bridge && (
        <div className="options-section">
          <div className="options-section-title">
            <RefreshCw size={18} color="#26b832" />
            Updates &amp; App Controls
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="option-card">
              <div>
                <div className="option-label">Execution Mode</div>
                <div className="option-desc">{appInfo.modeLabel}</div>
              </div>
              <button
                type="button"
                className="btn-green"
                onClick={() => bridge.switchExecutionMode()}
              >
                Switch
              </button>
            </div>

            <div className="option-card">
              <div>
                <div className="option-label">Software Updates</div>
                <div className="option-desc">
                  App v{appInfo.appVersion} · Core {appInfo.coreVersion}
                </div>
              </div>
              <button
                type="button"
                className="btn-green"
                onClick={() => bridge.checkForUpdates()}
              >
                <Download size={14} />
                Check Updates
              </button>
            </div>

            <div className="option-card">
              <div>
                <div className="option-label">App Diagnostics Log</div>
                <div className="option-desc">View background runtime &amp; startup logs</div>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => bridge.showAppLogs()}
              >
                <FileText size={14} />
                View Logs
              </button>
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-green"
                style={{ flex: 1, justifyContent: 'center', background: '#0ea5e9', padding: '12px 16px' }}
                onClick={() => bridge.restartMcsoa()}
              >
                <RotateCw size={16} />
                Restart MCSOA
              </button>
              <button
                type="button"
                className="btn-danger"
                style={{ flex: 1, justifyContent: 'center', padding: '12px 16px' }}
                onClick={() => bridge.stopMcsoa()}
              >
                <Power size={16} />
                Stop MCSOA
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PermissionRow({
  icon,
  title,
  desc,
  granted,
  onGrant,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
  granted: boolean;
  onGrant: () => void;
}) {
  return (
    <div className="option-card">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ marginTop: 2 }}>{icon}</div>
        <div>
          <div className="option-label">{title}</div>
          <div className="option-desc">{desc}</div>
        </div>
      </div>
      {granted ? (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            background: '#ecfdf5',
            color: '#15803d',
            padding: '5px 11px',
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 700,
            flexShrink: 0,
          }}
        >
          <CheckCircle2 size={14} />
          Allowed
        </span>
      ) : (
        <button type="button" className="btn-green" onClick={onGrant}>
          Grant
        </button>
      )}
    </div>
  );
}
