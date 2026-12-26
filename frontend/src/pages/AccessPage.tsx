import { Activity, KeyRound, Plus, Shield, Trash2, Wifi } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import type { AuthUser } from '../types';

interface AccessPageProps {
  onLoginRequired?: () => void;
}

export function AccessPage({ onLoginRequired }: AccessPageProps) {
  const [enabled, setEnabled] = useState(false);
  const [allowLanAccess, setAllowLanAccess] = useState(true);
  const [telemetryEnabled, setTelemetryEnabled] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [lanIp, setLanIp] = useState('');
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<AuthUser['role']>('admin');
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const [res, telRes] = await Promise.all([
        api.listUsers(),
        api.getTelemetrySettings().catch(() => ({ enabled: true })),
      ]);
      setEnabled(res.enabled);
      setAllowLanAccess(res.allowLanAccess);
      setTelemetryEnabled(telRes.enabled);
      setIsMobile(res.isMobile);
      setLanIp(res.lanIp);
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.createUser(username.trim(), password, role);
      setUsername('');
      setPassword('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggle = async () => {
    setError(null);
    try {
      const res = await api.toggleAuth(!enabled);
      setEnabled(res.enabled);
      if (res.enabled) {
        await api.logout().catch(() => {});
        onLoginRequired?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleLan = async () => {
    setError(null);
    if (!allowLanAccess && users.length === 0) {
      setError('Set a dashboard username & password below first — login is required when LAN access is enabled.');
      return;
    }
    try {
      const wasEnabled = enabled;
      const res = await api.toggleLanAccess(!allowLanAccess);
      setAllowLanAccess(res.allowLanAccess);
      setEnabled(res.enabled);
      if (!wasEnabled && res.enabled) {
        await api.logout().catch(() => {});
        onLoginRequired?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleTelemetry = async () => {
    setError(null);
    try {
      const res = await api.setTelemetryEnabled(!telemetryEnabled);
      setTelemetryEnabled(res.enabled);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this user?')) return;
    try {
      await api.deleteUser(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="page-container">
      <div className="page-header">
        <h1 className="page-title">Access</h1>
      </div>

      {error && <div className="alert-error">{error}</div>}

      <div className="options-section">
        <div className="option-card" style={{ marginBottom: 10 }}>
          <div>
            <div className="option-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Wifi size={18} color={allowLanAccess ? '#26b832' : '#6b7280'} />
              Allow Local Network (LAN) Dashboard Access
            </div>
            <div className="option-desc">
              {allowLanAccess
                ? `Other devices on your Wi-Fi can open this panel at http://${lanIp || 'this-device'}:${window.location.port || '3000'} (password login is enforced).`
                : isMobile
                ? 'Private by default on mobile — dashboard is accessible only on this device. Enabling LAN access requires a dashboard password below.'
                : 'Dashboard is accessible only from this device (localhost). Enabling LAN access requires a dashboard password below.'}
            </div>
          </div>
          <button
            type="button"
            className={`toggle-switch ${allowLanAccess ? 'on' : ''}`}
            onClick={() => void handleToggleLan()}
          />
        </div>

        <div className="option-card" style={{ marginBottom: 10 }}>
          <div>
            <div className="option-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Shield size={18} color="#26b832" />
              Require Login for Web Panel
            </div>
            <div className="option-desc">
              When enabled, anyone opening the panel must sign in with a user account below.
            </div>
          </div>
          <button
            type="button"
            className={`toggle-switch ${enabled ? 'on' : ''}`}
            onClick={() => void handleToggle()}
          />
        </div>

        <div className="option-card">
          <div>
            <div className="option-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Activity size={18} color={telemetryEnabled ? '#26b832' : '#6b7280'} />
              Anonymous Usage Statistics
            </div>
            <div className="option-desc">
              Sends an anonymous heartbeat (random ID, platform, version, and running server count — no IPs or server names) to help show live MCSOA adoption stats.
            </div>
          </div>
          <button
            type="button"
            className={`toggle-switch ${telemetryEnabled ? 'on' : ''}`}
            onClick={() => void handleToggleTelemetry()}
          />
        </div>
      </div>

      <div className="options-section">
        <div className="options-section-title">
          <KeyRound size={18} color="#26b832" />
          Panel Users ({users.length})
        </div>

        <form
          onSubmit={handleAddUser}
          style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}
        >
          <input
            className="option-input"
            style={{ flex: '1 1 160px' }}
            placeholder="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
          <input
            type="password"
            className="option-input"
            style={{ flex: '1 1 160px' }}
            placeholder="Password (min 4 chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={4}
          />
          <select
            className="option-select"
            value={role}
            onChange={(e) => setRole(e.target.value as AuthUser['role'])}
          >
            <option value="admin">Admin (Full Control)</option>
            <option value="operator">Operator (Manage Servers)</option>
            <option value="viewer">Viewer (Read-Only)</option>
          </select>
          <button type="submit" className="btn-green">
            <Plus size={15} /> Add User
          </button>
        </form>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {users.length === 0 ? (
            <div className="option-card" style={{ color: '#5f6670' }}>
              No panel users yet. Add an Admin user above before enabling login.
            </div>
          ) : (
            users.map((u) => (
              <div key={u.id} className="option-card">
                <div>
                  <div className="option-label">
                    {u.username}{' '}
                    <span
                      style={{
                        fontSize: 11.5,
                        background: '#eefbf0',
                        color: '#198a22',
                        padding: '2px 8px',
                        borderRadius: 999,
                        marginLeft: 6,
                        textTransform: 'uppercase',
                      }}
                    >
                      {u.role}
                    </span>
                  </div>
                </div>
                <button
                  className="btn-danger"
                  onClick={() => u.id && void handleDelete(u.id)}
                >
                  <Trash2 size={14} /> Remove
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
