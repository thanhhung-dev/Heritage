import type { DesignAssetName } from '@/features/knowledge/design-assets';

export interface AdminNavItem {
  href: string;
  label: string;
  icon: DesignAssetName;
  group: 'main' | 'administration';
  permissions: readonly string[];
  matchPrefixes?: readonly string[];
}

export const adminNavigation: readonly AdminNavItem[] = [
  {
    href: '/admin',
    label: 'Dashboard',
    icon: 'library-DashboardIcon',
    group: 'main',
    permissions: ['dashboard.read'],
  },
  {
    href: '/admin/heritages',
    label: 'Tours di sản',
    icon: 'library-Files',
    group: 'main',
    permissions: ['heritage.read'],
    matchPrefixes: ['/admin/heritages', '/admin/tours', '/admin/studio'],
  },
  {
    href: '/admin/documents',
    label: 'Document library',
    icon: 'library-FolderOpen',
    group: 'main',
    permissions: ['knowledge.read', 'storage.read'],
    matchPrefixes: ['/admin/documents'],
  },
  {
    href: '/admin/storage',
    label: 'R2 storage',
    icon: 'library-Database',
    group: 'main',
    permissions: ['storage.read'],
  },
  {
    href: '/admin/review-queue',
    label: 'Pending review',
    icon: 'library-ClipboardCheck',
    group: 'main',
    permissions: ['review.read'],
  },
  {
    href: '/admin/ingestion',
    label: 'Ingestion',
    icon: 'library-Hash',
    group: 'main',
    permissions: ['ingestion.read'],
  },
  {
    href: '/admin/audio-transcript',
    label: 'Audio & Transcript',
    icon: 'library-Database',
    group: 'main',
    permissions: ['heritage.read'],
  },
  {
    href: '/admin/members',
    label: 'Members',
    icon: 'library-Users',
    group: 'administration',
    permissions: ['member.read'],
  },
  {
    href: '/admin/roles',
    label: 'Roles & permissions',
    icon: 'library-CircleUserRound',
    group: 'administration',
    permissions: ['role.read'],
  },
  {
    href: '/admin/audit-log',
    label: 'Activity log',
    icon: 'library-Eye',
    group: 'administration',
    permissions: ['audit.read'],
  },
];

export function hasPermissions(
  grants: readonly string[] | undefined,
  required: readonly string[]
): boolean {
  return Array.isArray(grants) && required.every(permission => grants.includes(permission));
}

export function isNavItemActive(item: AdminNavItem, pathname: string): boolean {
  if (item.matchPrefixes) {
    return item.matchPrefixes.some(
      prefix => pathname === prefix || pathname.startsWith(`${prefix}/`)
    );
  }
  if (item.href === '/admin') return pathname === '/admin';
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export function routePermissions(pathname: string): readonly string[] {
  if (pathname.startsWith('/admin/documents/upload')) {
    return ['knowledge.read', 'storage.read', 'knowledge.upload', 'storage.upload'];
  }
  if (pathname.startsWith('/admin/documents/metadata')) {
    return ['knowledge.read', 'storage.read', 'knowledge.update'];
  }
  if (pathname.startsWith('/admin/studio/')) {
    return ['camera.read', 'scene.read'];
  }
  const entry = [...adminNavigation]
    .filter(item => isNavItemActive(item, pathname))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return entry?.permissions ?? ['admin.access'];
}
