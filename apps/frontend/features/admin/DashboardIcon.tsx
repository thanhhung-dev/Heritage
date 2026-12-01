import { DesignIcon } from '@/features/knowledge/DesignIcon';
import type { DesignAssetName } from '@/features/knowledge/design-assets';
import { AdminIcon, type AdminIconName } from './AdminIcon';

const dashboardIcons: Partial<Record<DesignAssetName, AdminIconName>> = {
  'library-DashboardIcon': 'dashboard', 'library-Files': 'document',
  'library-Hash': 'ingestion', 'library-Users': 'members', 'library-Eye': 'activity',
  'library-ArrowLeft': 'back', 'library-SearchIcon': 'search',
  'library-FolderOpen': 'folder', 'library-ClipboardCheck': 'review',
  'library-Database': 'audio', 'library-CircleUserRound': 'account',
  'library-CollapseSidebar': 'collapse',
};
export function DashboardIcon({ name }: { name: DesignAssetName | 'help' }) {
  const icon = name === 'help' ? 'help' : dashboardIcons[name];
  return icon ? <AdminIcon name={icon} />
    : <DesignIcon name={name as DesignAssetName} />;
}
