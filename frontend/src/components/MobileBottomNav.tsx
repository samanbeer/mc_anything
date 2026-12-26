import {
  Activity,
  Layers,
  Power,
  Settings,
  SlidersHorizontal,
  Terminal,
} from 'lucide-react';
import type { NavTab } from '../types';

interface MobileBottomNavProps {
  activeTab: NavTab;
  hasServer: boolean;
  onSelectTab: (tab: NavTab) => void;
}

export function MobileBottomNav({
  activeTab,
  hasServer,
  onSelectTab,
}: MobileBottomNavProps) {
  const isAndroidApp =
    typeof window !== 'undefined' && Boolean(window.McsoaAndroid?.isAndroidApp?.());

  const items: Array<{
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    requiresServer?: boolean;
  }> = [
    { id: 'server', label: 'Server', icon: <Power size={19} />, requiresServer: true },
    { id: 'console', label: 'Console', icon: <Terminal size={19} />, requiresServer: true },
    { id: 'options', label: 'Options', icon: <SlidersHorizontal size={19} />, requiresServer: true },
    { id: 'content', label: 'Content', icon: <Layers size={19} />, requiresServer: true },
    { id: 'taskmanager', label: 'Stats', icon: <Activity size={19} /> },
    ...(isAndroidApp
      ? [{ id: 'appsettings' as NavTab, label: 'App', icon: <Settings size={19} /> }]
      : []),
  ];

  return (
    <nav className="mobile-bottom-nav" aria-label="Quick navigation">
      {items.map((item) => {
        const disabled = item.requiresServer && !hasServer;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={`mobile-nav-btn ${active ? 'active' : ''}`}
            disabled={disabled}
            onClick={() => onSelectTab(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
