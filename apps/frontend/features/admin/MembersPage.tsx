'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { adminApi, jsonBody } from './api';
import { useAdminAccess } from './AdminShell';
import type { MemberRecord, Page } from './types';
import { AdminIcon } from './AdminIcon';
import styles from './figma-ops.module.css';

interface AccountRole { id: number; name: string }
interface MemberPage extends Page<MemberRecord> { total: number }
const roleLabel = (name: string) => name === 'ADMIN' ? 'Admin' : name === 'USER' ? 'Member' : name;
const active = (row: MemberRecord) => row.is_active && (!row.locked_until || new Date(row.locked_until).getTime() <= Date.now());
const updatedLabel = (value: string | null) => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }) : 'Not recorded';
const message = (error: unknown) => error instanceof Error ? error.message : 'Unable to complete the request.';

export default function MembersPage() {
  const { can, user } = useAdminAccess();
  const [members, setMembers] = useState<MemberRecord[]>([]);
  const [roles, setRoles] = useState<AccountRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mode, setMode] = useState<'list' | 'create'>('list');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [draftRole, setDraftRole] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newRole, setNewRole] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError('');
    try {
      const catalog = await adminApi<AccountRole[]>('/members/roles', { signal });
      const rows: MemberRecord[] = [];
      let cursor: string | null = null;
      do {
        const page: MemberPage = await adminApi(`/members?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { signal });
        rows.push(...page.items); cursor = page.next_cursor;
      } while (cursor);
      if (signal?.aborted) return;
      setRoles(catalog); setMembers(rows);
      setNewRole(current => current || String((catalog.find(role => role.name === 'USER') ?? catalog[0])?.id ?? ''));
    } catch (failure) {
      if (!signal?.aborted) {
        setMembers([]); setRoles([]); setSelectedId(null);
        setError(message(failure));
      }
    }
    finally { if (!signal?.aborted) setLoading(false); }
  }, []);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  const filtered = useMemo(() => members.filter(row => {
    const q = search.trim().toLowerCase();
    return (!q || `${row.username} ${row.email}`.toLowerCase().includes(q))
      && (!roleFilter || String(row.role_id) === roleFilter)
      && (!statusFilter || (statusFilter === 'active') === active(row));
  }), [members, search, roleFilter, statusFilter]);
  const selected = filtered.find(row => row.id === selectedId) ?? filtered[0];
  useEffect(() => setDraftRole(String(selected?.role_id ?? '')), [selected]);
  const isSelf = (id: number) => String(id) === String(user?.account_id);
  const manage = can('member.manage');

  async function patch(row: MemberRecord, changes: { role_id?: number; is_active?: boolean }) {
    if (busy || loading || !manage) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await adminApi<MemberRecord>(`/members/${row.id}`, { method: 'PATCH', ...jsonBody({ ...changes, expected_updated_at: row.updated_at }) });
      setMembers(current => current.map(item => item.id === saved.id ? saved : item));
      setNotice(`Updated ${saved.username}.`);
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy || !manage || !newRole) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await adminApi<MemberRecord>('/members', { method: 'POST', ...jsonBody({ username: username.trim(), email: email.trim(), password, role_id: Number(newRole) }) });
      setMembers(current => [...current, saved]); setSelectedId(saved.id);
      setUsername(''); setEmail(''); setPassword(''); setSearch(''); setRoleFilter(''); setStatusFilter(''); setMode('list');
      setNotice(`Created ${saved.username}. Share the initial password securely with the member.`);
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  function table(compact = false) {
    const rows = compact ? members : filtered;
    return <div className={styles['table-box']}><table className={styles['table']} style={compact ? { minWidth: 0 } : undefined}>
      <thead><tr><th>Username</th>{!compact && <th>Email address</th>}<th>Role</th><th>Account status</th>{!compact && <><th>Updated (UTC)</th><th>Actions</th></>}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.id} className={!compact && selected?.id === row.id ? styles['row-selected'] : undefined}>
        <td><span className={styles['cell-primary']}>{row.username}</span></td>{!compact && <td>{row.email}</td>}
        <td><span className={styles['status-pill']}>{roleLabel(row.role)}</span></td>
        <td><span className={`${styles['status-pill']} ${!active(row) ? styles['status-pill-muted'] : ''}`}>{active(row) ? 'Active' : 'Locked'}</span></td>
        {!compact && <><td>{updatedLabel(row.updated_at)}</td><td><div className={styles['header-actions']}>
          <button type="button" className={styles['row-action-btn']} onClick={() => setSelectedId(row.id)}>Manage</button>
          <button type="button" className={styles['row-action-btn']} disabled={busy || loading || !manage || isSelf(row.id)} onClick={() => void patch(row, { is_active: !active(row) })}>{active(row) ? 'Lock' : 'Unlock'}</button>
        </div></td></>}
      </tr>)}</tbody></table>{!rows.length && <p className={styles['info-note']}>{loading ? 'Loading accounts…' : error ? 'Accounts could not be loaded. Try refreshing.' : 'No accounts match your filters.'}</p>}</div>;
  }
  return <section className={styles['page']} aria-label={mode === 'create' ? 'Create member' : 'Members'} aria-busy={loading || busy}>
    <header className={styles['header']}><div className={styles['header-copy']}><h1>{mode === 'create' ? 'Create member' : 'Members'}</h1><p>{mode === 'create' ? 'Create an account and assign its workspace role.' : 'Manage workspace accounts, role assignments, and account access.'}</p></div>
      <div className={styles['header-actions']}><button type="button" className={styles['btn']} disabled={busy || loading} onClick={() => mode === 'create' ? setMode('list') : void load()}>{mode === 'create' ? 'Back to Members' : 'Refresh'}</button>
        {mode === 'list' && manage && <button type="button" className={`${styles['btn']} ${styles['btn-primary']}`} disabled={loading || !roles.length} onClick={() => { setError(''); setNotice(''); setMode('create'); }}><AdminIcon name="plus" size={16} />Create member</button>}</div></header>
    {error && <div className={styles['info-note']} role="alert">{error} <button type="button" className={styles['breadcrumb-btn']} disabled={busy || loading} onClick={() => void load()}>Reload accounts</button></div>}
    {notice && <div className={styles['info-note']} role="status">{notice}</div>}
    {mode === 'create' ? <div className={styles['split-create']}><form className={styles['stack']} onSubmit={event => void create(event)}><div className={styles['card']}>
      <div className={styles['card-heading']}><h2>Account details</h2><p>Fields marked * are required.</p></div>
      <div className={styles['field-block']}><label className={styles['field-title']} htmlFor="member-username">Username *</label><input id="member-username" className={styles['text-input']} autoComplete="off" required maxLength={255} value={username} onChange={event => setUsername(event.target.value)} /></div>
      <div className={styles['field-block']}><label className={styles['field-title']} htmlFor="member-email">Email address *</label><input id="member-email" type="email" className={styles['text-input']} autoComplete="off" required maxLength={255} value={email} onChange={event => setEmail(event.target.value)} /></div>
      <div className={styles['field-block']}><label className={styles['field-title']} htmlFor="member-password">Initial password *</label><input id="member-password" type="password" className={styles['text-input']} autoComplete="new-password" required minLength={12} maxLength={1024} value={password} onChange={event => setPassword(event.target.value)} /><span className={styles['meta-label']}>At least 12 characters. Share it securely with the member.</span></div>
      <div className={styles['field-block']}><span className={styles['field-title']} id="member-role-label">Role *</span><div className={styles['role-cards']} role="group" aria-labelledby="member-role-label">{roles.map(role => <button key={role.id} type="button" aria-pressed={newRole === String(role.id)} className={`${styles['role-choice']} ${newRole === String(role.id) ? styles['role-choice-active'] : ''}`} onClick={() => setNewRole(String(role.id))}><span className={styles['radio-dot']} /><div><div className={styles['cell-primary']}>{roleLabel(role.name)}</div><div className={styles['cell-secondary']}>{role.name === 'ADMIN' ? 'Manage the admin workspace and accounts.' : role.name === 'USER' ? 'Access the Heritage user experience.' : role.name}</div></div></button>)}</div></div>
      <div className={styles['divider-section']}><span className={styles['meta-label']}>Initial account status</span><span>Active · Sign in with the initial password</span></div>
      <div className={styles['header-actions']}><button type="button" className={styles['btn']} disabled={busy} onClick={() => setMode('list')}>Cancel</button><button type="submit" className={`${styles['btn']} ${styles['btn-primary']}`} disabled={busy || loading || !manage || !username.trim() || !newRole}>{busy ? 'Creating…' : 'Create account'}</button></div>
    </div></form><aside className={styles['card']}><div className={styles['card-heading']}><h2>Existing workspace accounts</h2><p>{members.length} accounts · {members.filter(row => row.role === 'ADMIN').length} Admins</p></div>{table(true)}</aside></div> : <>
      <div className={styles['filter-row']}><input type="search" className={styles['search-input']} placeholder="Search username or email…" aria-label="Search members" value={search} onChange={event => setSearch(event.target.value)} />
        <select className={styles['filter-select']} aria-label="Role filter" value={roleFilter} onChange={event => setRoleFilter(event.target.value)}><option value="">Role: All</option>{roles.map(role => <option key={role.id} value={role.id}>Role: {roleLabel(role.name)}</option>)}</select>
        <select className={styles['filter-select']} aria-label="Status filter" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="">Status: All</option><option value="active">Active</option><option value="locked">Locked</option></select><span className={styles['count-label']}>{members.length} accounts</span></div>
      <div>{table()}<div className={styles['table-footer']}><span>{loading ? 'Refreshing accounts…' : `Showing ${filtered.length} of ${members.length} accounts`}</span><span>Database accounts</span></div></div>
      {selected && <article className={styles['card']}><div className={styles['card-heading']}><h2>Selected account</h2><p>{selected.username} · {selected.email}{isSelf(selected.id) ? ' · Your account' : ''}</p></div><div className={styles['meta-grid-2']}>
        <div className={styles['field-block']}><label className={styles['meta-label']} htmlFor="assign-role-select">Assign role</label><div className={styles['filter-row']}><select id="assign-role-select" className={styles['filter-select']} value={draftRole} disabled={busy || loading || !manage || isSelf(selected.id)} onChange={event => setDraftRole(event.target.value)}>{!selected.role_id && <option value="">No role assigned</option>}{roles.map(role => <option key={role.id} value={role.id}>{roleLabel(role.name)}</option>)}</select><button type="button" className={`${styles['btn']} ${styles['btn-primary']}`} disabled={busy || loading || !manage || isSelf(selected.id) || !draftRole || Number(draftRole) === selected.role_id} onClick={() => void patch(selected, { role_id: Number(draftRole) })}>Save role</button></div></div>
        <div className={styles['field-block']}><span className={styles['meta-label']}>Account access</span><div className={styles['filter-row']}><button type="button" className={styles['btn']} disabled={busy || loading || !manage || isSelf(selected.id)} onClick={() => void patch(selected, { is_active: !active(selected) })}>{active(selected) ? 'Lock account' : 'Unlock account'}</button><span className={styles['meta-label']}>{isSelf(selected.id) ? 'Your own role and access are protected.' : 'Role and access changes revoke existing sessions.'}</span></div></div>
      </div></article>}
    </>}
  </section>;
}
