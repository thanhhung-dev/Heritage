import type { ReactNode } from 'react';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import AdminShell from '@/features/admin/AdminShell';

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}

const ADMIN_NAV = [
  { key: '/admin', label: 'Dashboard', icon: <DashboardOutlined /> },
  { key: '/admin/tours', label: 'Heritage Tours', icon: <FileTextOutlined /> },
  { key: '/admin/documents', label: 'Document library', icon: <FileTextOutlined /> },
  { key: '/admin/review-queue', label: 'Pending review', icon: <AuditOutlined /> },
  { key: '/admin/ingestion', label: 'Ingestion', icon: <NumberOutlined /> },
  { key: '/admin/audio-transcript', label: 'Audio & Transcript', icon: <SoundOutlined /> },
];

const ADMINISTRATION_NAV = [
  { key: '/admin/members', label: 'Members', icon: <TeamOutlined /> },
  { key: '/admin/audit-log', label: 'Activity log', icon: <EyeOutlined /> },
];

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const [access, setAccess] = useState<{ path: string; state: 'checking' | 'allowed' | 'unavailable' | 'forbidden' }>({ path: '', state: 'checking' });

  useEffect(() => {
    if (pathname !== '/admin/tours') return;
    const mobile = window.matchMedia('(max-width: 767px)');
    const updateSidebar = () => setCollapsed(mobile.matches);
    updateSidebar();
    mobile.addEventListener('change', updateSidebar);
    return () => mobile.removeEventListener('change', updateSidebar);
  }, [pathname]);

  useEffect(() => {
    if (pathname === '/admin/login') { setAccess({ path: '', state: 'checking' }); return; }
    let controller: AbortController | undefined;
    function revalidate() {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      // Keep an already-authorized page mounted while rechecking this same route.
      setAccess(previous => previous.path === pathname && previous.state === 'allowed' ? previous : { path: pathname, state: 'checking' });
      const token = adminToken();
      if (!token) { router.replace('/admin/login'); return; }
      void verifyAdmin(token, current.signal).then(result => {
        if (current.signal.aborted) return;
        if (result === 'unauthorized') { clearAdminSession(); router.replace('/admin/login'); }
        else setAccess({ path: pathname, state: result });
      });
    }
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') revalidate();
    }
    revalidate();
    window.addEventListener('storage', revalidate);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      controller?.abort();
      window.removeEventListener('storage', revalidate);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [pathname, router]);

  async function handleSignOut() {
    const confirmed = await signOutAdmin();
    resetDocuments();
    router.replace(confirmed ? '/admin/login' : '/admin/login?logout=unconfirmed');
  }

  if (pathname === '/admin/login') return <>{children}</>;

  if (access.path !== pathname || access.state !== 'allowed') {
    return <main role="status" style={{ padding: 32, color: 'var(--auth-text)', background: 'var(--auth-panel)', minHeight: '100vh' }}>
      {access.path === pathname && access.state === 'forbidden' ? 'This account does not have administrator access.' : access.path === pathname && access.state === 'unavailable' ? 'Unable to verify your session. Please try again.' : 'Checking admin session…'}
      {access.path === pathname && (access.state === 'forbidden' || access.state === 'unavailable') && <p><Link href="/admin/login">Back to admin sign in</Link></p>}
    </main>;
  }

  return (
    <ConfigProvider
      theme={{
        token: {
          colorPrimary: '#FA500F',
          borderRadius: 8,
          fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
        },
      }}
    >
      <AntApp>
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap"
        />
        <div
          style={{
            display: 'flex',
            height: '100vh',
            overflow: 'hidden',
            backgroundColor: '#F8F7F3',
            fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
            color: '#111827',
          }}
        >
          {/* Sidebar sáng BoardUI / Figma (#F8F7F3) */}
          <aside
            style={{
              width: collapsed ? 68 : 260,
              flexShrink: 0,
              height: '100vh',
              backgroundColor: '#F8F7F3',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              transition: 'width 0.2s ease',
              userSelect: 'none',
            }}
          >
            {/* App switcher / Header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: collapsed ? 'center' : 'space-between',
                padding: collapsed ? '18px 0' : '18px 16px 14px 18px',
              }}
            >
              <Link
                href="/admin"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  textDecoration: 'none',
                }}
              >
                <HeritageLogo size={23} />
                {!collapsed && (
                  <span
                    style={{
                      fontWeight: 800,
                      fontSize: 16,
                      letterSpacing: '0.03em',
                      color: '#000000',
                    }}
                  >
                    HERITAGE
                  </span>
                )}
              </Link>

              {!collapsed && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#6B7280' }}>
                  <button
                    type="button"
                    aria-label="Search"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: 4,
                      cursor: 'pointer',
                      color: '#6B7280',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    <SearchOutlined style={{ fontSize: 14 }} />
                  </button>
                  <button
                    type="button"
                    aria-label="Toggle sidebar"
                    onClick={() => setCollapsed(true)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: 4,
                      cursor: 'pointer',
                      color: '#6B7280',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    <LayoutOutlined style={{ fontSize: 14 }} />
                  </button>
                </div>
              )}
            </div>

            {collapsed && (
              <button
                type="button"
                aria-label="Expand sidebar"
                onClick={() => setCollapsed(false)}
                style={{
                  margin: '0 auto 8px',
                  background: 'transparent',
                  border: 'none',
                  padding: 6,
                  cursor: 'pointer',
                  color: '#6B7280',
                }}
              >
                <LayoutOutlined style={{ fontSize: 15 }} />
              </button>
            )}

            {/* Navigation */}
            <nav style={{ flex: 1, overflowY: 'auto', padding: '8px 14px' }}>
              {!collapsed && (
                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: 500,
                    color: '#9CA3AF',
                    letterSpacing: '0.04em',
                    padding: '6px 8px 6px',
                  }}
                >
                  HERITAGE ADMIN
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {ADMIN_NAV.map((item) => {
                  const active = pathname === item.key;
                  return (
                    <Link
                      key={item.key}
                      href={item.key}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: collapsed ? 'center' : 'flex-start',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 8,
                        fontSize: 13,
                        fontWeight: active ? 500 : 400,
                        color: active ? '#111827' : '#374151',
                        backgroundColor: active ? '#ECEAE4' : 'transparent',
                        textDecoration: 'none',
                        transition: 'background-color 0.15s ease',
                      }}
                    >
                      <span style={{ fontSize: 14, color: active ? '#111827' : '#4B5563', display: 'flex' }}>
                        {item.icon}
                      </span>
                      {!collapsed && <span>{item.label}</span>}
                    </Link>
                  );
                })}
              </div>

              {!collapsed && (
                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: 500,
                    color: '#9CA3AF',
                    letterSpacing: '0.04em',
                    padding: '18px 8px 6px',
                  }}
                >
                  ADMINISTRATION
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: collapsed ? 16 : 0 }}>
                {ADMINISTRATION_NAV.map((item) => {
                  const active = pathname === item.key;
                  return (
                    <Link
                      key={item.key}
                      href={item.key}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: collapsed ? 'center' : 'flex-start',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 8,
                        fontSize: 13,
                        fontWeight: active ? 500 : 400,
                        color: active ? '#111827' : '#374151',
                        backgroundColor: active ? '#ECEAE4' : 'transparent',
                        textDecoration: 'none',
                        transition: 'background-color 0.15s ease',
                      }}
                    >
                      <span style={{ fontSize: 14, color: active ? '#111827' : '#4B5563', display: 'flex' }}>
                        {item.icon}
                      </span>
                      {!collapsed && <span>{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </nav>

            {/* Support & Account ở đáy */}
            <div style={{ padding: '12px 14px 18px' }}>
              {!collapsed && (
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 500,
                    color: '#9CA3AF',
                    padding: '0 8px 6px',
                  }}
                >
                  Support
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 10 }}>
                <Link
                  href="/"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: collapsed ? 'center' : 'flex-start',
                    gap: 10,
                    padding: '7px 10px',
                    borderRadius: 8,
                    fontSize: 13,
                    fontWeight: 400,
                    color: '#374151',
                    textDecoration: 'none',
                  }}
                >
                  <ArrowLeftOutlined style={{ fontSize: 13, color: '#4B5563' }} />
                  {!collapsed && <span>Back to Chat</span>}
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: collapsed ? 'center' : 'flex-start',
                    gap: 10,
                    padding: '7px 10px',
                    borderRadius: 8,
                    fontSize: 13,
                    fontWeight: 400,
                    color: '#374151',
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontFamily: 'inherit',
                  }}
                >
                  <UserOutlined style={{ fontSize: 13, color: '#4B5563' }} />
                  {!collapsed && <span>Account / Sign out</span>}
                </button>
              </div>

              <div
                style={{
                  paddingTop: 10,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: collapsed ? 'center' : 'space-between',
                  paddingLeft: collapsed ? 0 : 8,
                  paddingRight: collapsed ? 0 : 8,
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <div
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: '50%',
                      backgroundColor: '#EAE8E1',
                      color: '#4B5563',
                      fontSize: 12,
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    HT
                  </div>
                  {!collapsed && (
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 500,
                          color: '#111827',
                          lineHeight: 1.25,
                        }}
                      >
                        Hung
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 400,
                          color: '#9CA3AF',
                          lineHeight: 1.25,
                        }}
                      >
                        Default Workspace
                      </div>
                    </div>
                  )}
                </div>

                {!collapsed && (
                  <span style={{ fontSize: 12, color: '#6B7280' }}>⌄</span>
                )}
              </div>
            </div>
          </aside>

          {/* Workspace Surround */}
          <main
            style={{
              flex: 1,
              minWidth: 0,
              height: '100vh',
              padding: '10px 10px 10px 0',
              display: 'flex',
            }}
          >
            <div
              style={{
                flex: 1,
                minWidth: 0,
                backgroundColor: '#FFFFFF',
                borderRadius: 12,
                border: '1px solid #EBE9E2',
                overflowY: 'auto',
              }}
            >
              {children}
            </div>
          </main>
        </div>
      </AntApp>
    </ConfigProvider>
  );
}
