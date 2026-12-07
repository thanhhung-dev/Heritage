'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { App, Button, ConfigProvider, Dropdown, Modal, Result, theme } from 'antd';
import { AUTH_CHANGE_EVENT, getUser, updateStoredUser, type User } from '@/lib/auth';
import { adminToken, clearAdminSession, signOutAdmin } from '@/features/admin-auth/admin-session';
import { AdminIdentityError, readAdminIdentity, type AdminIdentity } from '@/features/admin-auth/admin-identity';
import { adminLandingPath } from '@/features/admin-auth/landing';
import { isAdminLoginPath } from '@/features/admin-auth/admin-gate';
import { AdminIcon } from '@/features/admin/AdminIcon';
import AdminSidebar from '@/features/admin/AdminSidebar';
import { adminNavigation, hasPermissions, isNavItemActive, routePermissions } from '@/features/admin/navigation';
import { useAdminQuery } from '@/features/admin/use-admin-query';
import { AdminApiError } from '@/features/admin/api';
import { QueryState } from '@/features/admin/AdminPage';
import styles from '@/features/admin/admin-shell.module.css';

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
  const revalidateIdentity = identity.revalidate;
  const verifiedAccount = identity.data?.user.account_id;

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
      if (document.visibilityState !== 'visible') return;
      // A download/preview tab must not destroy the current workspace on return.
      // Account changes still use a full reload; API failures still clear access.
      let sameAccount = false;
      try { sameAccount = Boolean(verifiedAccount && getUser()?.account_id === verifiedAccount); } catch { /* Full verification below. */ }
      if (sameAccount) revalidateIdentity(); else reloadIdentity();
    }
    window.addEventListener('storage', reloadIdentity);
    window.addEventListener(AUTH_CHANGE_EVENT, reloadIdentity);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('storage', reloadIdentity);
      window.removeEventListener(AUTH_CHANGE_EVENT, reloadIdentity);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [reloadIdentity, revalidateIdentity, verifiedAccount]);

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
    { label: 'Build', items: visibleItems.filter(item => item.group === 'main') },
    { label: 'Administration', items: visibleItems.filter(item => item.group === 'administration') },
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
        <AdminSidebar
          collapsed={collapsed}
          onChangeCollapsed={changeSidebarCollapsed}
          searchOpen={searchOpen}
          onToggleSearch={() => {
            setSearchOpen(value => !value);
            setSearch('');
          }}
          search={search}
          onSearchChange={setSearch}
          onCloseSearch={() => {
            setSearchOpen(false);
            setSearch('');
          }}
          pathname={pathname}
          groups={groups}
          hasVisibleItems={visibleItems.length > 0}
          accountMenu={accountMenu}
          initials={initials}
          userName={name}
        />

        <div className={styles['main-column']}>
          <header className={styles['topbar']}>
            <nav className={styles['breadcrumbs']} aria-label="Breadcrumb">
              <Link href="/admin">
                {activeItem?.group === 'administration' ? 'Administration' : 'Build'}
              </Link>
              <span className={styles['breadcrumb-sep']} aria-hidden="true">/</span>
              <span aria-current="page">{activeItem?.label ?? 'Overview'}</span>
            </nav>
            <div className={styles['topbar-actions']}>
              <Link href="/" className={styles['site-link']} aria-label="View website"><AdminIcon name="globe" size={15} />View website<AdminIcon name="arrow" size={13} /></Link>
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
        <div className={styles['floating-help']}>
          <button type="button" className={styles['topbar-help']} onClick={() => setHelpOpen(true)} aria-label="Workspace help"><AdminIcon name="help" size={16} /></button>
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
          colorPrimary: '#18181b',
          colorTextLightSolid: '#ffffff',
          colorBgContainer: '#ffffff',
          colorBgElevated: '#ffffff',
          colorBorder: '#e4e4e7',
          colorBorderSecondary: '#f4f4f5',
          colorText: '#18181b',
          colorTextSecondary: '#71717a',
          borderRadius: 6,
          fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
        },
        components: {
          Button: {
            primaryColor: '#ffffff',
          },
        },
      }}
    >
      <App>{isAdminLoginPath(pathname) ? children : <Workspace>{children}</Workspace>}</App>
    </ConfigProvider>
  );
}
