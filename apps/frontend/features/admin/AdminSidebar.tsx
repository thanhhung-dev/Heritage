'use client';

import Link from 'next/link';
import { Dropdown, type MenuProps } from 'antd';
import { KnowledgeBrand } from '@/features/knowledge/DesignIcon';
import { AdminIcon } from '@/features/admin/AdminIcon';
import { DashboardIcon } from '@/features/admin/DashboardIcon';
import { isNavItemActive, type AdminNavItem } from '@/features/admin/navigation';
import styles from '@/features/admin/AdminSidebar.module.css';

export interface AdminNavGroup {
  label: string;
  items: AdminNavItem[];
}

export interface AdminSidebarProps {
  collapsed: boolean;
  onChangeCollapsed: (value: boolean) => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  onCloseSearch: () => void;
  pathname: string;
  groups: AdminNavGroup[];
  hasVisibleItems: boolean;
  accountMenu: MenuProps;
  initials: string;
  userName: string;
}

export default function AdminSidebar({
  collapsed,
  onChangeCollapsed,
  searchOpen,
  onToggleSearch,
  search,
  onSearchChange,
  onCloseSearch,
  pathname,
  groups,
  hasVisibleItems,
  accountMenu,
  initials,
  userName,
}: AdminSidebarProps) {
  return (
    <aside className={`${styles['sidebar']} ${collapsed ? styles['collapsed'] : ''}`}>
      <div className={styles['brand']}>
        {collapsed ? (
          <button
            type="button"
            className={styles['brand-link']}
            onClick={() => onChangeCollapsed(false)}
            aria-label="Expand navigation"
            aria-expanded={false}
            aria-controls="admin-navigation"
            title="Expand navigation"
          >
            <KnowledgeBrand large />
          </button>
        ) : (
          <Link className={styles['brand-link']} href="/admin" aria-label="Heritage Admin">
            <KnowledgeBrand large />
          </Link>
        )}
        {!collapsed && (
          <div className={styles['brand-actions']}>
            <button
              type="button"
              className={styles['icon-button']}
              onClick={onToggleSearch}
              aria-label="Search navigation"
              aria-expanded={searchOpen}
            >
              <DashboardIcon name="library-SearchIcon" />
            </button>
            <button
              type="button"
              className={styles['icon-button']}
              onClick={() => {
                onChangeCollapsed(true);
                onCloseSearch();
              }}
              aria-label="Collapse navigation"
              aria-expanded={true}
              aria-controls="admin-navigation"
            >
              <AdminIcon name="collapse" />
            </button>
          </div>
        )}
      </div>

      {searchOpen && (
        <div className={styles['search']}>
          <input
            autoFocus
            type="search"
            aria-label="Find an admin page"
            placeholder="Find a page…"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                onCloseSearch();
              }
            }}
          />
        </div>
      )}

      <nav id="admin-navigation" className={styles['navigation']} aria-label="Admin navigation">
        {groups
          .filter((group) => group.items.length > 0)
          .map((group) => (
            <div className={styles['group']} key={group.label}>
              {!collapsed && <div className={styles['nav-label']}>{group.label}</div>}
              {group.items.map((item) => (
                <Link
                  className={styles['nav-item']}
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  aria-label={item.label}
                  aria-current={isNavItemActive(item, pathname) ? 'page' : undefined}
                >
                  {item.href === '/admin/heritages' ? (
                    <AdminIcon name="heritage" />
                  ) : item.href === '/admin/roles' ? (
                    <AdminIcon name="roles" />
                  ) : (
                    <DashboardIcon name={item.icon} />
                  )}
                  {!collapsed && <span>{item.label}</span>}
                </Link>
              ))}
            </div>
          ))}

        {!hasVisibleItems && <p className={styles['no-results']}>No pages found.</p>}
      </nav>

      <div className={styles['footer']}>
        {!collapsed && (
          <Link href="/" className={styles['portal-card']}>
            <span className={styles['portal-card-label']}>
              <AdminIcon name="globe" size={16} />
              <span>Public Portal</span>
            </span>
            <span className={styles['spectrum-bars']} aria-hidden="true">
              <span style={{ backgroundColor: '#ffaf01' }} />
              <span style={{ backgroundColor: '#ff8204' }} />
              <span style={{ backgroundColor: '#fa500f' }} />
              <span style={{ backgroundColor: '#e61300' }} />
              <span style={{ backgroundColor: '#c4001d' }} />
            </span>
          </Link>
        )}
        <div className={styles['account']}>
          <Dropdown menu={accountMenu} trigger={['click']} placement="topLeft">
            <button className={styles['account-button']} aria-label="Open account menu">
              <span className={styles['avatar']} aria-hidden="true">
                {initials}
              </span>
              {!collapsed && (
                <span className={styles['account-info']}>
                  <strong>{userName}</strong>
                  <small>Default Workspace</small>
                </span>
              )}
            </button>
          </Dropdown>
        </div>
      </div>
    </aside>
  );
}
