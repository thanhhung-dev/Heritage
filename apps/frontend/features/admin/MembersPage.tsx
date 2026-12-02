'use client';

import { useCallback, useEffect, useState } from 'react';
import { AdminIcon } from './AdminIcon';
import { useAdminAccess } from './AdminShell';
import styles from './figma-ops.module.css';
import { memberClient } from './members/client';
import type {
  AccountRole,
  Capabilities,
  CreateMember,
  LibraryScope,
  Member,
  MemberChanges,
  MemberPage,
} from './members/contracts';
import { CreateMemberView } from './members/CreateMemberView';
import {
  formatErrorMessage,
  isMemberActive,
  memberDisplayName,
} from './members/helpers';
import { MemberFiltersBar } from './members/MemberFiltersBar';
import { MembersTable } from './members/MembersTable';
import { SelectedAccountPanel } from './members/SelectedAccountPanel';
import { AccessEnforcementNotice, RoleSummary } from './members/RoleSummary';

const PAGE_LIMIT = 20;

const DEFAULT_CAPABILITIES: Capabilities = {
  workspace_ready: false,
  setup_email: false,
  library_permissions: false,
  last_active: false,
};

const EMPTY_PAGE: MemberPage = {
  items: [],
  next_cursor: null,
  total: 0,
  offset: 0,
  has_more: false,
  admin_count: 0,
  member_count: 0,
};

export default function MembersPage() {
  const { can, user } = useAdminAccess();
  const canManage = can('member.manage');

  const [roles, setRoles] = useState<AccountRole[]>([]);
  const [capabilities, setCapabilities] = useState<Capabilities>(DEFAULT_CAPABILITIES);
  const [libraryCatalog, setLibraryCatalog] = useState<LibraryScope[]>([]);
  const [libraryError, setLibraryError] = useState('');
  const [pageData, setPageData] = useState<MemberPage>(EMPTY_PAGE);

  const [metaLoading, setMetaLoading] = useState(true);
  const [listLoading, setListLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [mode, setMode] = useState<'list' | 'create'>('list');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | 'active' | 'locked'>('');
  const [offset, setOffset] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadMetadata = useCallback(async (signal?: AbortSignal) => {
    setMetaLoading(true);
    try {
      const [fetchedRoles, fetchedCaps] = await Promise.all([
        memberClient.roles(signal),
        memberClient.capabilities(signal).catch(failure => {
          if (signal?.aborted) throw failure;
          return DEFAULT_CAPABILITIES;
        }),
      ]);
      if (signal?.aborted) return;
      setRoles(fetchedRoles);
      setCapabilities(fetchedCaps);

      if (fetchedCaps.library_permissions) {
        try {
          const libraries = await memberClient.libraries(signal);
          if (!signal?.aborted) {
            setLibraryCatalog(libraries);
            setLibraryError('');
          }
        } catch (libFailure) {
          if (!signal?.aborted) {
            setLibraryCatalog([]);
            setLibraryError(formatErrorMessage(libFailure, 'R2 library catalog is currently unavailable.'));
          }
        }
      } else {
        setLibraryCatalog([]);
        setLibraryError('');
      }
    } catch (failure) {
      if (!signal?.aborted) {
        setRoles([]);
        setCapabilities(DEFAULT_CAPABILITIES);
        setLibraryCatalog([]);
        setError(formatErrorMessage(failure));
      }
    } finally {
      if (!signal?.aborted) setMetaLoading(false);
    }
  }, []);

  const loadMembers = useCallback(async (signal?: AbortSignal) => {
    setListLoading(true);
    setError('');
    try {
      const nextPage = await memberClient.list(
        {
          q: debouncedSearch,
          role_id: roleFilter,
          status: statusFilter,
          offset,
          limit: PAGE_LIMIT,
        },
        signal,
      );
      if (signal?.aborted) return;
      setPageData(nextPage);
    } catch (failure) {
      if (!signal?.aborted) {
        setPageData(EMPTY_PAGE);
        setError(formatErrorMessage(failure));
      }
    } finally {
      if (!signal?.aborted) setListLoading(false);
    }
  }, [debouncedSearch, roleFilter, statusFilter, offset]);

  useEffect(() => {
    const controller = new AbortController();
    void loadMetadata(controller.signal);
    return () => controller.abort();
  }, [loadMetadata]);

  useEffect(() => {
    const controller = new AbortController();
    void loadMembers(controller.signal);
    return () => controller.abort();
  }, [loadMembers]);

  const loading = metaLoading || listLoading;
  const selected = pageData.items.find(item => item.id === selectedId) ?? pageData.items[0] ?? null;

  function refreshAll() {
    setNotice('');
    void loadMetadata();
    void loadMembers();
  }

  async function handlePatch(member: Member, changes: MemberChanges, summary: string) {
    if (busy || loading || !canManage) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await memberClient.update(member, changes);
      setPageData(current => ({
        ...current,
        items: current.items.map(item => (item.id === saved.id ? saved : item)),
      }));
      setSelectedId(saved.id);
      setNotice(summary);
      await loadMembers();
    } catch (failure) {
      setError(formatErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleResendSetup(member: Member) {
    if (busy || loading || !canManage) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await memberClient.resendSetup(member);
      if (result.status === 'sent') {
        setNotice(`Sent a fresh password setup email to ${member.email}.`);
      } else {
        setError(`Could not deliver the password setup email to ${member.email}. Verify SMTP settings on the backend.`);
      }
    } catch (failure) {
      setError(formatErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate(payload: CreateMember): Promise<boolean> {
    if (busy || !canManage) return false;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await memberClient.create(payload);
      // The new row may be beyond the first page. Fetch it by its unique email
      // instead of selecting an ID that is absent from the current result.
      setSearch(saved.email);
      setDebouncedSearch(saved.email);
      setRoleFilter('');
      setStatusFilter('');
      setOffset(0);
      setSelectedId(saved.id);
      setMode('list');
      if (saved.setup_email_status === 'sent') {
        setNotice(`Created ${memberDisplayName(saved)} and sent a password setup email to ${saved.email}.`);
      } else if (saved.setup_email_status === 'failed') {
        setNotice(`Created ${memberDisplayName(saved)}, but sending the setup email failed. Use Resend setup email in Selected account.`);
      } else {
        setNotice(`Created ${memberDisplayName(saved)}. Share the initial password securely with the member.`);
      }
      return true;
    } catch (failure) {
      setError(formatErrorMessage(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className={`${styles['page']} ${styles['members-page']}`}
      aria-label={mode === 'create' ? 'Create member' : 'Members'}
      aria-busy={loading || busy}
    >
      <header className={styles['header']}>
        <div className={styles['header-copy']}>
          <h1>{mode === 'create' ? 'Create member' : 'Members'}</h1>
          <p>
            {mode === 'create'
              ? 'Create a database account, assign its role, and configure knowledge library access.'
              : 'Manage database accounts, role assignments, permitted libraries, and account access.'}
          </p>
        </div>
        <div className={styles['header-actions']}>
          <button
            type="button"
            className={styles['btn']}
            disabled={busy || loading}
            onClick={() => (mode === 'create' ? setMode('list') : refreshAll())}
          >
            {mode === 'create' ? 'Back to Members' : 'Refresh'}
          </button>
          {mode === 'list' && canManage && (
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-primary']}`}
              disabled={loading || !roles.length}
              onClick={() => {
                setError('');
                setNotice('');
                setMode('create');
              }}
            >
              <AdminIcon name="plus" size={16} />
              Create member
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className={styles['inline-error']} role="alert">
          <span>{error}</span>
          <button
            type="button"
            className={styles['breadcrumb-btn']}
            disabled={busy || loading}
            onClick={refreshAll}
          >
            Reload accounts
          </button>
        </div>
      )}

      {notice && (
        <div className={styles['inline-notice']} role="status">
          {notice}
        </div>
      )}

      {mode === 'create' ? (
        <CreateMemberView
          roles={roles}
          capabilities={capabilities}
          libraryCatalog={libraryCatalog}
          libraryError={libraryError}
          existingMembers={pageData.items}
          total={pageData.total}
          adminCount={pageData.admin_count}
          memberCount={pageData.member_count}
          currentAccountId={user?.account_id}
          canManage={canManage}
          loading={loading}
          busy={busy}
          error={error}
          onCancel={() => setMode('list')}
          onSubmit={handleCreate}
        />
      ) : (
        <>
          <MemberFiltersBar
            search={search}
            roleFilter={roleFilter}
            statusFilter={statusFilter}
            roles={roles}
            total={pageData.total}
            adminCount={pageData.admin_count}
            memberCount={pageData.member_count}
            disabled={busy}
            onSearchChange={setSearch}
            onRoleFilterChange={value => {
              setRoleFilter(value);
              setOffset(0);
            }}
            onStatusFilterChange={value => {
              setStatusFilter(value);
              setOffset(0);
            }}
            onClearFilters={() => {
              setSearch('');
              setDebouncedSearch('');
              setRoleFilter('');
              setStatusFilter('');
              setOffset(0);
            }}
          />

          <MembersTable
            items={pageData.items}
            selectedId={selected?.id ?? null}
            currentAccountId={user?.account_id}
            canManage={canManage}
            loading={loading}
            busy={busy}
            error={error}
            lastActiveEnabled={capabilities.last_active}
            offset={pageData.offset}
            limit={PAGE_LIMIT}
            total={pageData.total}
            hasMore={pageData.has_more}
            onSelect={setSelectedId}
            onToggleLock={member =>
              void handlePatch(
                member,
                { is_active: !isMemberActive(member) },
                `${isMemberActive(member) ? 'Locked' : 'Unlocked'} ${memberDisplayName(member)}.`,
              )
            }
            onPageChange={setOffset}
          />

          {selected && (
            <SelectedAccountPanel
              member={selected}
              roles={roles}
              capabilities={capabilities}
              libraryCatalog={libraryCatalog}
              libraryError={libraryError}
              isSelf={String(selected.id) === String(user?.account_id ?? '')}
              canManage={canManage}
              busy={busy}
              loading={loading}
              onPatch={handlePatch}
              onResendSetup={handleResendSetup}
            />
          )}
          <div className={styles['role-summary-grid']}>
            <RoleSummary role="member" />
            <RoleSummary role="admin" />
          </div>
          <AccessEnforcementNotice />
        </>
      )}
    </section>
  );
}
