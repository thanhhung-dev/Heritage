'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { App, Button, ConfigProvider, Dropdown, Modal, Result, theme } from 'antd';
import { AUTH_CHANGE_EVENT, updateStoredUser, type User } from '@/lib/auth';
import { adminToken, clearAdminSession, signOutAdmin } from '@/features/admin-auth/admin-session';
import { AdminIdentityError, readAdminIdentity, type AdminIdentity } from '@/features/admin-auth/admin-identity';
import { adminLandingPath } from '@/features/admin-auth/landing';
import { isAdminLoginPath } from '@/features/admin-auth/admin-gate';
import { KnowledgeBrand } from '@/features/knowledge/DesignIcon';
import { DashboardIcon } from './DashboardIcon';
import { AdminIcon } from './AdminIcon';
import { adminNavigation, hasPermissions, isNavItemActive, routePermissions } from './navigation';
import { useAdminQuery } from './use-admin-query';
import { AdminApiError } from './api';
import { QueryState } from './AdminPage';
import styles from './admin-shell.module.css';

interface AccessContextValue {
  user: User | null;
  legacy: boolean;
}

const Access = createContext<AccessContextValue>({ user: null, legacy: true });

function sidebarPreferenceKey(mobile: boolean) {
  return `heritage:admin:sidebar:${mobile ? 'mobile' : 'desktop'}:v1`;
}

async function loadWorkspaceIdentity(_path: string, options: RequestInit): Promise<AdminIdentity> {
  const token = adminToken();
  if (!token) throw new AdminApiError('Please sign in to continue.', 401);
  try {
    const identity = await readAdminIdentity(token, { signal: options.signal ?? undefined });
    updateStoredUser({ ...identity.user, permissions: identity.user.permissions }, token);
    return identity;
  } catch (error) {
    if (error instanceof AdminIdentityError) {
      if (error.status === 401 && adminToken() === token) clearAdminSession();
      throw new AdminApiError(error.message, error.status);
    }
    throw error;
  }
}

export function useAdminAccess() {
  const { user, legacy } = useContext(Access);
  return {
    user,
    legacy,
    can: (...required: string[]) => (legacy ? Boolean(user) : hasPermissions(user?.permissions, required)),
  };
}

function Workspace({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const identity = useAdminQuery<AdminIdentity>('/me', 0, loadWorkspaceIdentity);
  const reloadIdentity = identity.reload;

  const [collapsed, setCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 640px)').matches;
    try {
      const preference = window.localStorage.getItem(sidebarPreferenceKey(mobile));
      setCollapsed(preference === 'collapsed' ? true : preference === 'expanded' ? false : mobile);
    } catch {
      setCollapsed(mobile);
    }
  }, []);

  function changeSidebarCollapsed(value: boolean) {
    setCollapsed(value);
    try {
      const mobile = window.matchMedia('(max-width: 640px)').matches;
      window.localStorage.setItem(sidebarPreferenceKey(mobile), value ? 'collapsed' : 'expanded');
    } catch {
      // Keep navigation usable if the browser blocks storage or its quota is full.
    }
  }

  useEffect(() => {
    function visible() {
      if (document.visibilityState === 'visible') reloadIdentity();
    }
    window.addEventListener('storage', reloadIdentity);
    window.addEventListener(AUTH_CHANGE_EVENT, reloadIdentity);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('storage', reloadIdentity);
      window.removeEventListener(AUTH_CHANGE_EVENT, reloadIdentity);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [reloadIdentity]);

  useEffect(() => {
    if (identity.error instanceof AdminApiError && identity.error.status === 401) {
      router.replace('/admin/login?next=' + encodeURIComponent(pathname));
    }
  }, [identity.error, pathname, router]);

  useEffect(() => {
    if (
      pathname === '/admin' &&
      identity.data &&
      !identity.data.legacy &&
      !hasPermissions(identity.data.user.permissions, ['dashboard.read'])
    ) {
      const destination = adminLandingPath(identity.data.user);
      if (destination !== pathname) router.replace(destination);
    }
  }, [identity.data, pathname, router]);

  if (!identity.data) {
    return (
      <main className={styles['full']}>
        {identity.error instanceof AdminApiError && identity.error.status === 401 ? (
          <p role="status">Opening Admin sign-in…</p>
        ) : identity.error ? (
          <Result
            status={identity.error instanceof AdminApiError && identity.error.status === 403 ? '403' : 'warning'}
            title="Unable to open Admin workspace"
            subTitle={identity.error.message}
            extra={
              <>
                <Button type="primary" onClick={identity.reload}>
                  Try again
                </Button>
                <Link href={'/admin/login?next=' + encodeURIComponent(pathname)}>Sign in again</Link>
                <Link href="/">Back to Home</Link>
              </>
            }
          />
        ) : (
          <QueryState {...identity} />
        )}
      </main>
    );
  }

  const { user, legacy } = identity.data;
  const allowed = legacy
    ? true
    : hasPermissions(user.permissions, ['admin.access', ...routePermissions(pathname)]);

  async function logout() {
    const ok = await signOutAdmin();
    router.replace('/admin/login' + (ok ? '' : '?logout=unconfirmed'));
  }

  const name = user.username || 'Administrator';
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0])
    .join('')
    .toUpperCase();

  const visibleItems = adminNavigation.filter(
    item =>
      (legacy || hasPermissions(user.permissions, item.permissions)) &&
      item.label.toLowerCase().includes(search.toLowerCase())
  );

  const activeItem = adminNavigation.find(item => isNavItemActive(item, pathname));
  const groups = [
    { label: 'HERITAGE ADMIN', items: visibleItems.filter(item => item.group === 'main') },
    { label: 'ADMINISTRATION', items: visibleItems.filter(item => item.group === 'administration') },
  ];

  const accountMenu = {
    items: [
      { key: 'profile', label: <Link href="/profile">Account Profile</Link> },
      { key: 'home', label: <Link href="/">Back to Home</Link> },
      { key: 'refresh', label: 'Refresh access', onClick: identity.reload },
      { key: 'sign-out', label: 'Sign out', danger: true, onClick: () => void logout() },
    ],
  };

  return (
    <Access.Provider value={{ user, legacy }}>
      <div className={styles['shell']} data-sidebar-collapsed={collapsed}>
        <a className={styles['skip-link']} href="#admin-main">Skip to content</a>
        <aside className={`${styles['sidebar']} ${collapsed ? styles['collapsed'] : ''}`}>
          <div className={styles['brand']}>
            {collapsed ? (
              <button type="button" className={styles['brand-link']} onClick={() => changeSidebarCollapsed(false)}
                aria-label="Expand navigation" aria-expanded={false} aria-controls="admin-navigation" title="Expand navigation">
                <KnowledgeBrand large />
              </button>
            ) : (
              <Link className={styles['brand-link']} href="/admin" aria-label="Heritage Admin">
                <KnowledgeBrand large />
              </Link>
            )}
            {!collapsed && (
              <>
                <button
                  type="button"
                  className={styles['icon-button']}
                  onClick={() => {
                    setSearchOpen(value => !value);
                    setSearch('');
                  }}
                  aria-label="Search navigation"
                  aria-expanded={searchOpen}
                >
                  <DashboardIcon name="library-SearchIcon" />
                </button>
                <button
                  type="button"
                  className={styles['icon-button']}
                  onClick={() => {
                    changeSidebarCollapsed(true);
                    setSearchOpen(false);
                    setSearch('');
                  }}
                  aria-label="Collapse navigation"
                  aria-expanded={true}
                  aria-controls="admin-navigation"
                >
                  <AdminIcon name="collapse" />
                </button>
              </>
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
                onChange={event => setSearch(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Escape') {
                    setSearchOpen(false);
                    setSearch('');
                  }
                }}
              />
            </div>
          )}

          <nav id="admin-navigation" className={styles['navigation']} aria-label="Admin navigation">
            {groups
              .filter(group => group.items.length > 0)
              .map(group => (
                <div className={styles['group']} key={group.label}>
                  {!collapsed && <div className={styles['nav-label']}>{group.label}</div>}
                  {group.items.map(item => (
                    <Link
                      className={styles['nav-item']}
                      key={item.href}
                      href={item.href}
                      title={item.label}
                      aria-label={item.label}
                      aria-current={isNavItemActive(item, pathname) ? 'page' : undefined}
                    >
                      {item.href === '/admin/heritages' ? <AdminIcon name="heritage" />
                        : item.href === '/admin/storage' ? <AdminIcon name="storage" />
                        : item.href === '/admin/roles' ? <AdminIcon name="roles" />
                        : <DashboardIcon name={item.icon} />}
                      {!collapsed && <span>{item.label}</span>}
                    </Link>
                  ))}
                </div>
              ))}

            {!visibleItems.length && <p className={styles['no-results']}>No pages found.</p>}

            <div className={styles['group']}>
              {!collapsed && <div className={styles['nav-label']}>Support</div>}
              <Link className={styles['nav-item']} href="/chat" title="Back to Chat" aria-label="Back to Chat">
                <DashboardIcon name="library-ArrowLeft" />
                {!collapsed && <span>Back to Chat</span>}
              </Link>
              <Dropdown menu={accountMenu} trigger={['click']} placement="bottomLeft">
                <button
                  type="button"
                  className={styles['nav-item']}
                  title="Account / Sign out"
                  aria-label="Account / Sign out"
                >
                  <DashboardIcon name="library-CircleUserRound" />
                  {!collapsed && <span>Account / Sign out</span>}
                </button>
              </Dropdown>
            </div>
          </nav>

          <div className={styles['account']}>
            <Dropdown menu={accountMenu} trigger={['click']} placement="topLeft">
              <button className={styles['account-button']} aria-label="Open account menu">
                <span className={styles['avatar']} aria-hidden="true">
                  {initials}
                </span>
                {!collapsed && (
                  <span className={styles['account-info']}>
                    <strong>{name}</strong>
                    <small>Heritage workspace</small>
                  </span>
                )}
              </button>
            </Dropdown>
          </div>
        </aside>

        <div className={styles['main-column']}>
          <header className={styles['topbar']}>
            <nav className={styles['breadcrumbs']} aria-label="Breadcrumb">
              <Link href="/admin">Workspace</Link><AdminIcon name="chevron" size={14} />
              <span aria-current="page">{activeItem?.label ?? 'Administration'}</span>
            </nav>
            <div className={styles['topbar-actions']}>
              <Link href="/" className={styles['site-link']} aria-label="View website"><AdminIcon name="globe" size={16} />View website<AdminIcon name="arrow" size={14} /></Link>
              <button type="button" className={styles['topbar-help']} onClick={() => setHelpOpen(true)} aria-label="Workspace help"><AdminIcon name="help" size={18} /></button>
            </div>
          </header>
        <main id="admin-main" tabIndex={-1} className={styles['workspace']}>
          {allowed ? (
            children
          ) : (
            <Result
              status="403"
              title="Access restricted"
              subTitle="Your account does not have permission to view this page."
            />
          )}
        </main>
        </div>
        <Modal
          title="Workspace help"
          open={helpOpen}
          onCancel={() => setHelpOpen(false)}
          footer={
            <Button
              onClick={() => {
                setHelpOpen(false);
                identity.reload();
              }}
            >
              Refresh access
            </Button>
          }
        >
          <p>
            {legacy
              ? 'Running in frontend compatibility mode: pages render Figma workflows with local fallback data until the matching Admin API endpoints are connected.'
              : 'Workspace statistics reflect managed documents, heritage tours, and ingestion jobs.'}
          </p>
          <p>Signed in as {user.email}.</p>
          <Link href="/faq">Help Center</Link>
        </Modal>
      </div>
    </Access.Provider>
  );
}

export default function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <ConfigProvider
      theme={{
        inherit: false,
        algorithm: theme.defaultAlgorithm,
        token: {
          colorPrimary: '#fa500f',
          colorBgContainer: '#ffffff',
          colorBgElevated: '#ffffff',
          colorText: '#201f1c',
          borderRadius: 8,
          fontFamily: 'Inter, Arial, sans-serif',
        },
      }}
    >
      <App>{isAdminLoginPath(pathname) ? children : <Workspace>{children}</Workspace>}</App>
    </ConfigProvider>
  );
}
