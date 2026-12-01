/* eslint-disable @next/next/no-img-element -- Preserve the original Figma SVG dimensions. */
import { DesignIcon } from '@/features/knowledge/DesignIcon';
import type { DesignAssetName } from '@/features/knowledge/design-assets';
import styles from './admin-shell.module.css';

const dashboardIcons: Partial<Record<DesignAssetName, string>> = {
  'library-DashboardIcon': 'dashboard', 'library-Files': 'documents',
  'library-Hash': 'ingestion', 'library-Users': 'members', 'library-Eye': 'activity',
  'library-ArrowLeft': 'chat', 'library-SearchIcon': 'search',
};
export function DashboardIcon({ name }: { name: DesignAssetName | 'help' }) {
  const file = name === 'help' ? 'help' : dashboardIcons[name];
  return file ? <span className={styles['icon']} aria-hidden="true"><img src={`/admin-dashboard/${file}.svg`} alt="" /></span>
    : <DesignIcon name={name as DesignAssetName} />;
}
