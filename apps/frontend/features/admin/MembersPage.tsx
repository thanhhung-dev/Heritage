'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { adminApi, jsonBody, queryString } from './api';
import { useAdminAccess } from './AdminShell';
import type { MemberRecord, Page, RoleRecord } from './types';
import styles from './figma-ops.module.css';
import { AdminIcon } from './AdminIcon';

interface EnrichedMember {
  id: number;
  name: string;
  email: string;
  role: 'Admin' | 'Member' | 'Knowledge Manager' | 'Content Editor';
  role_id: number;
  is_active: boolean;
  last_active_label: string;
  updated_at: string;
}

const INITIAL_DEMO_MEMBERS: EnrichedMember[] = [
  {
    id: 1,
    name: 'Hung',
    email: 'admin@example.com',
    role: 'Admin',
    role_id: 2,
    is_active: true,
    last_active_label: '20 Oct, 09:12',
    updated_at: '2026-10-20T09:12:00Z',
  },
  {
    id: 2,
    name: 'Mai Nguyen',
    email: 'mai.nguyen@example.com',
    role: 'Member',
    role_id: 1,
    is_active: true,
    last_active_label: '20 Oct, 08:40',
    updated_at: '2026-10-20T08:40:00Z',
  },
  {
    id: 3,
    name: 'Linh Tran',
    email: 'linh.tran@example.com',
    role: 'Knowledge Manager',
    role_id: 3,
    is_active: true,
    last_active_label: '20 Oct, 08:50',
    updated_at: '2026-10-20T08:50:00Z',
  },
  {
    id: 4,
    name: 'Alex Morgan',
    email: 'alex.morgan@example.com',
    role: 'Admin',
    role_id: 2,
    is_active: true,
    last_active_label: '19 Oct, 17:10',
    updated_at: '2026-10-19T17:10:00Z',
  },
  {
    id: 5,
    name: 'Daniel Park',
    email: 'daniel.park@example.com',
    role: 'Content Editor',
    role_id: 4,
    is_active: false,
    last_active_label: '16 Oct, 11:35',
    updated_at: '2026-10-16T11:35:00Z',
  },
];

function mapApiMember(row: MemberRecord): EnrichedMember {
  const upper = row.role.toUpperCase();
  const role: EnrichedMember['role'] = upper.includes('ADMIN')
    ? 'Admin'
    : upper.includes('KNOWLEDGE')
      ? 'Knowledge Manager'
      : upper.includes('EDITOR')
        ? 'Content Editor'
        : 'Member';
  return {
    id: row.id,
    name: row.username,
    email: row.email,
    role,
    role_id: row.role_id ?? 1,
    is_active: row.is_active && (!row.locked_until || new Date(row.locked_until).getTime() <= Date.now()),
    last_active_label: new Date(row.updated_at).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }),
    updated_at: row.updated_at,
  };
}

export default function MembersPage() {
  const { can } = useAdminAccess();
  const [members, setMembers] = useState<EnrichedMember[]>(INITIAL_DEMO_MEMBERS);
  const [isDemo, setIsDemo] = useState(true);
  const [roleCatalog, setRoleCatalog] = useState<RoleRecord[]>([]);
  const [mode, setMode] = useState<'list' | 'create'>('list');

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Locked'>('All');
  const [selectedId, setSelectedId] = useState<number>(2);
  const [draftRole, setDraftRole] = useState<EnrichedMember['role']>('Member');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  // Create account form (Figma 1001:11601)
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [initialPassword, setInitialPassword] = useState('');
  const [newRole, setNewRole] = useState<'Member' | 'Admin'>('Member');
  const [libraryScope, setLibraryScope] = useState('Vietnam · Central, Northern, Southern');
  const [sendSetupEmail, setSendSetupEmail] = useState(true);

  const loadMembers = useCallback(async () => {
    try {
      const res = await adminApi<Page<MemberRecord>>('/members' + queryString({}));
      const roles = await adminApi<RoleRecord[]>('/roles').catch(() => []);
      setRoleCatalog(roles);
      const mapped = res.items.map(mapApiMember);
      setMembers(mapped);
      setIsDemo(false);
      if (mapped[0]) setSelectedId(mapped[0].id);
    } catch {
      setIsDemo(true);
    }
  }, []);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter(m => {
      if (roleFilter !== 'All' && m.role !== roleFilter) return false;
      if (statusFilter === 'Active' && !m.is_active) return false;
      if (statusFilter === 'Locked' && m.is_active) return false;
      if (q && !`${m.name} ${m.email} ${m.role}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [members, search, roleFilter, statusFilter]);

  const selected = useMemo(
    () => members.find(m => m.id === selectedId) ?? filtered[0] ?? null,
    [members, filtered, selectedId]
  );

  useEffect(() => {
    if (selected) setDraftRole(selected.role);
  }, [selected]);

  const adminCount = useMemo(() => members.filter(m => m.role === 'Admin').length, [members]);

  function apiRoleId(role: EnrichedMember['role']) {
    const names = role === 'Member' ? ['MEMBER', 'USER'] : [role.toUpperCase().replaceAll(' ', '_')];
    const match = roleCatalog.find(candidate => names.includes(candidate.name.toUpperCase().replaceAll(' ', '_')));
    if (!match) throw new Error(`The API does not provide the ${role} role. Reload the roles before assigning it.`);
    return match.id;
  }

  async function handleSaveRole() {
    if (!selected || busy || !can('member.manage')) return;
    setBusy(true);
    setNotice('');
    try {
      if (!isDemo) {
        await adminApi(`/members/${selected.id}`, {
          method: 'PATCH',
          ...jsonBody({
            username: selected.name,
            email: selected.email,
            role_id: apiRoleId(draftRole),
            is_active: selected.is_active,
            expected_updated_at: selected.updated_at,
          }),
        });
        await loadMembers();
      } else {
        setMembers(prev =>
          prev.map(m => (m.id === selected.id ? { ...m, role: draftRole } : m))
        );
      }
      setNotice(`Updated role for ${selected.name} to ${draftRole}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to update role.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleLock(target: EnrichedMember) {
    if (busy || !can('member.manage')) return;
    setBusy(true);
    setNotice('');
    try {
      const nextActive = !target.is_active;
      if (!isDemo) {
        await adminApi(`/members/${target.id}`, {
          method: 'PATCH',
          ...jsonBody({
            username: target.name,
            email: target.email,
            role_id: target.role_id,
            is_active: nextActive,
            expected_updated_at: target.updated_at,
          }),
        });
        await loadMembers();
      } else {
        setMembers(prev =>
          prev.map(m => (m.id === target.id ? { ...m, is_active: nextActive } : m))
        );
      }
      setNotice(`${nextActive ? 'Unlocked' : 'Locked'} account ${target.email}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to update account access.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateMember(event: FormEvent) {
    event.preventDefault();
    if (!fullName.trim() || !email.trim() || busy || !can('member.manage')) return;
    if (!isDemo && initialPassword.length < 12) {
      setNotice('Enter an initial password with at least 12 characters.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      if (!isDemo) {
        await adminApi('/members', {
          method: 'POST',
          ...jsonBody({
            username: fullName.trim(),
            email: email.trim(),
            password: initialPassword,
            role_id: apiRoleId(newRole),
          }),
        });
        await loadMembers();
      } else {
        const nextId = members.reduce((max, m) => Math.max(max, m.id), 0) + 1;
        const created: EnrichedMember = {
          id: nextId,
          name: fullName.trim(),
          email: email.trim(),
          role: newRole,
          role_id: newRole === 'Admin' ? 2 : 1,
          is_active: true,
          last_active_label: 'Just created',
          updated_at: new Date().toISOString(),
        };
        setMembers(prev => [created, ...prev]);
        setSelectedId(created.id);
      }
      setFullName('');
      setEmail('');
      setInitialPassword('');
      setMode('list');
      setNotice(isDemo ? 'Created preview account. Changes reset on reload.' : 'Created workspace account successfully.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to create account.');
    } finally {
      setBusy(false);
    }
  }

  // Figma 1001:11601 — Create member screen
  if (mode === 'create') {
    return (
      <section className={styles['page']} aria-label="Create member">
        <div className={styles['breadcrumb']}>
          <button type="button" className={styles['breadcrumb-btn']} onClick={() => setMode('list')}>
            Members
          </button>
          <span>/</span>
          <span>Create account</span>
        </div>

        <header className={styles['header']}>
          <div className={styles['header-copy']}>
            <h1>Create member</h1>
            <p>Assign a workspace role and library permissions before sending setup instructions.</p>
          </div>
          <button type="button" className={styles['btn']} onClick={() => setMode('list')}>
            Back to Members
          </button>
        </header>

        {isDemo && (
          <div className={styles['demo-bar']}>
            <span className={styles['demo-tag']}>DEMO DATA</span>
            <span className={styles['demo-desc']}>
              Preview mode · Account changes apply to this preview only and reset on reload
            </span>
          </div>
        )}

        {notice && <div className={styles['info-note']} role="status">{notice}</div>}

        <div className={styles['split-create']}>
          <form className={styles['stack']} onSubmit={e => void handleCreateMember(e)}>
            <div className={styles['card']}>
              <div className={styles['card-heading']}>
                <h2>Account details</h2>
                <p>Fields marked * are required.</p>
              </div>

              <div className={styles['field-block']}>
                <label className={styles['field-title']} htmlFor="member-fullname">
                  Full name *
                </label>
                <input
                  id="member-fullname"
                  className={styles['text-input']}
                  placeholder="Sofia Le"
                  required
                  value={fullName}
                  onChange={e => setFullName(e.target.value)}
                />
              </div>

              <div className={styles['field-block']}>
                <label className={styles['field-title']} htmlFor="member-email">
                  Email address *
                </label>
                <input
                  id="member-email"
                  type="email"
                  className={styles['text-input']}
                  placeholder="sofia.le@example.com"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                />
                <span className={styles['meta-label']}>
                  Use a unique email address for this account.
                </span>
              </div>

              {!isDemo && <div className={styles['field-block']}>
                <label className={styles['field-title']} htmlFor="member-password">Initial password *</label>
                <input id="member-password" type="password" autoComplete="new-password"
                  className={styles['text-input']} required minLength={12} value={initialPassword}
                  onChange={e => setInitialPassword(e.target.value)} />
                <span className={styles['meta-label']}>Use at least 12 characters. Share it securely with the member.</span>
              </div>}

              <div className={styles['field-block']}>
                <span className={styles['field-title']}>Role *</span>
                <div className={styles['role-cards']}>
                  <button
                    type="button"
                    className={`${styles['role-choice']} ${
                      newRole === 'Member' ? styles['role-choice-active'] : ''
                    }`}
                    onClick={() => setNewRole('Member')}
                  >
                    <span className={styles['radio-dot']} />
                    <div>
                      <div className={styles['cell-primary']}>Member</div>
                      <div className={styles['cell-secondary']}>
                        Contribute documents within permitted library access.
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className={`${styles['role-choice']} ${
                      newRole === 'Admin' ? styles['role-choice-active'] : ''
                    }`}
                    onClick={() => setNewRole('Admin')}
                  >
                    <span className={styles['radio-dot']} />
                    <div>
                      <div className={styles['cell-primary']}>Admin</div>
                      <div className={styles['cell-secondary']}>
                        Manage documents, reviews, ingestion, and all accounts.
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              <div className={styles['field-block']}>
                <label className={styles['field-title']} htmlFor="member-library-scope">
                  Permitted library *
                </label>
                <select
                  id="member-library-scope"
                  className={styles['filter-select']}
                  style={{ width: '100%' }}
                  value={libraryScope}
                  disabled={!isDemo}
                  onChange={e => setLibraryScope(e.target.value)}
                >
                  <option value="Vietnam · Central, Northern, Southern">
                    Vietnam · Central, Northern, Southern
                  </option>
                  <option value="Vietnam · Central only">Vietnam · Central only</option>
                  <option value="Vietnam · Northern only">Vietnam · Northern only</option>
                  <option value="Vietnam · Southern only">Vietnam · Southern only</option>
                </select>
                <span className={styles['meta-label']}>
                  {isDemo ? 'Preview the permitted folders for this account.' : 'Folder-level access is not available on the current Members API.'}
                </span>
              </div>

              <div className={styles['divider-section']}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={isDemo && sendSetupEmail}
                    disabled={!isDemo}
                    onChange={e => setSendSetupEmail(e.target.checked)}
                  />
                  <span className={styles['field-title']}>
                    Send a secure password setup email
                  </span>
                </label>
                <p className={styles['meta-label']}>
                  {isDemo ? 'Preview only. No email will be sent.' : 'Setup email is not available on the current Members API. Use the initial password above.'}
                </p>
                <div className={styles['meta-field']}>
                  <span className={styles['meta-label']}>Initial account status</span>
                  <span className={styles['meta-value']}>
                    {isDemo ? 'Preview account' : 'Active · Sign in with the initial password'}
                  </span>
                </div>
              </div>

              <div
                className={styles['divider-section']}
                style={{ flexDirection: 'row', justifyContent: 'flex-end' }}
              >
                <button
                  type="button"
                  className={styles['btn']}
                  disabled={busy}
                  onClick={() => setMode('list')}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`${styles['btn']} ${styles['btn-primary']}`}
                  disabled={busy || !can('member.manage') || !fullName.trim() || !email.trim()}
                >
                  Create account
                </button>
              </div>
            </div>
          </form>

          <aside className={styles['card']}>
            <div className={styles['card-heading']}>
              <h2>Existing workspace accounts</h2>
              <p>
                {members.length} accounts · {adminCount} Admins · {members.length - adminCount}{' '}
                Members
              </p>
            </div>

            <div className={styles['table-box']}>
              <table className={styles['table']} style={{ minWidth: 0 }}>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th style={{ width: 130 }}>Role</th>
                    <th style={{ width: 100 }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map(account => (
                    <tr key={account.id} style={{ height: 48 }}>
                      <td style={{ height: 48 }}>{account.name}</td>
                      <td style={{ height: 48 }}>
                        <span className={styles['status-pill']}>{account.role}</span>
                      </td>
                      <td style={{ height: 48 }}>
                        <span
                          className={`${styles['status-pill']} ${
                            account.is_active ? '' : styles['status-pill-muted']
                          }`}
                        >
                          {account.is_active ? 'Active' : 'Locked'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </aside>
        </div>
      </section>
    );
  }

  // Figma 999:19488 — Members list & inline Selected account management
  return (
    <section className={styles['page']} aria-label="Members">
      <header className={styles['header']}>
        <div className={styles['header-copy']}>
          <h1>Members</h1>
          <p>Manage workspace accounts, role assignments, and account access states.</p>
        </div>
        <div className={styles['header-actions']}>
          {can('member.manage') && (
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-primary']}`}
              onClick={() => setMode('create')}
            >
              <AdminIcon name="plus" size={16} />Create member
            </button>
          )}
        </div>
      </header>

      {isDemo && (
        <div className={styles['demo-bar']}>
          <span className={styles['demo-tag']}>DEMO DATA</span>
          <span className={styles['demo-desc']}>
            Preview mode · Illustrative accounts until Backend Members API is connected
          </span>
        </div>
      )}

      {notice && (
        <div className={styles['info-note']} role="status">
          <div className={styles['info-note-title']}>{notice}</div>
        </div>
      )}

      <div className={styles['filter-row']}>
        <input
          type="search"
          className={styles['search-input']}
          placeholder="Search name or email…"
          aria-label="Search members"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <select
          className={styles['filter-select']}
          aria-label="Role filter"
          value={roleFilter}
          onChange={e => setRoleFilter(e.target.value)}
        >
          <option value="All">Role: All</option>
          <option value="Admin">Role: Admin</option>
          <option value="Knowledge Manager">Role: Knowledge Manager</option>
          <option value="Content Editor">Role: Content Editor</option>
          <option value="Member">Role: Member</option>
        </select>
        <select
          className={styles['filter-select']}
          aria-label="Status filter"
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value as typeof statusFilter)}
        >
          <option value="All">Status: All</option>
          <option value="Active">Status: Active</option>
          <option value="Locked">Status: Locked</option>
        </select>
        <div className={styles['spacer']} />
        <span className={styles['count-label']}>
          {members.length} accounts · {adminCount} Admins · {members.length - adminCount} Members
        </span>
      </div>

      <div className={styles['stack']}>
        <div className={styles['table-box']}>
          <table className={styles['table']}>
            <thead>
              <tr>
                <th>Name</th>
                <th style={{ width: 290 }}>Email</th>
                <th style={{ width: 165 }}>Role</th>
                <th style={{ width: 140 }}>Account status</th>
                <th style={{ width: 165 }}>Last active (UTC)</th>
                <th style={{ width: 170 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(row => {
                const isSelected = selected?.id === row.id;
                return (
                  <tr
                    key={row.id}
                    className={isSelected ? styles['row-selected'] : undefined}
                    onClick={() => setSelectedId(row.id)}
                  >
                    <td>
                      <div className={styles['cell-primary']}>{row.name}</div>
                    </td>
                    <td>{row.email}</td>
                    <td>
                      <span className={styles['status-pill']}>{row.role}</span>
                    </td>
                    <td>
                      <span
                        className={`${styles['status-pill']} ${
                          row.is_active ? '' : styles['status-pill-muted']
                        }`}
                      >
                        {row.is_active ? 'Active' : 'Locked'}
                      </span>
                    </td>
                    <td>{row.last_active_label}</td>
                    <td onClick={e => e.stopPropagation()}>
                      <div className={styles['header-actions']}>
                        <button
                          type="button"
                          className={styles['row-action-btn']}
                          onClick={() => setSelectedId(row.id)}
                        >
                          Assign role
                        </button>
                        <button
                          type="button"
                          className={styles['row-action-btn']}
                          disabled={busy || !can('member.manage')}
                          onClick={() => void handleToggleLock(row)}
                        >
                          {row.is_active ? 'Lock' : 'Unlock'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className={styles['table-footer']}>
          <span>
            Showing {filtered.length} of {members.length} accounts
          </span>
          <span>Page 1 of 1</span>
        </div>
      </div>

      {selected && (
        <article className={styles['card']}>
          <div className={styles['card-heading']}>
            <h2>Selected account</h2>
            <p>
              {selected.name} · {selected.email}
            </p>
          </div>

          <div className={styles['meta-grid-2']}>
            <div className={styles['field-block']}>
              <label className={styles['meta-label']} htmlFor="assign-role-select">
                Assign role
              </label>
              <div className={styles['filter-row']}>
                <select
                  id="assign-role-select"
                  className={styles['filter-select']}
                  style={{ width: 250 }}
                  value={draftRole}
                  onChange={e => setDraftRole(e.target.value as EnrichedMember['role'])}
                >
                  <option value="Member">Member</option>
                  <option value="Content Editor">Content Editor</option>
                  <option value="Knowledge Manager">Knowledge Manager</option>
                  <option value="Admin">Admin</option>
                </select>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-primary']}`}
                  disabled={busy || !can('member.manage') || draftRole === selected.role}
                  onClick={() => void handleSaveRole()}
                >
                  Save role
                </button>
              </div>
            </div>

            <div className={styles['field-block']}>
              <span className={styles['meta-label']}>Account access</span>
              <div className={styles['filter-row']}>
                <button
                  type="button"
                  className={styles['btn']}
                  disabled={busy || !can('member.manage')}
                  onClick={() => void handleToggleLock(selected)}
                >
                  {selected.is_active ? 'Lock account' : 'Unlock account'}
                </button>
                <span className={styles['meta-label']}>
                  {selected.is_active
                    ? 'Locking immediately revokes active sessions.'
                    : 'Account is currently locked from signing in.'}
                </span>
              </div>
            </div>
          </div>
        </article>
      )}
    </section>
  );
}
