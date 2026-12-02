'use client';

import { useEffect, useState, type FormEvent } from 'react';
import styles from '../figma-ops.module.css';
import type { AccountRole, Capabilities, CreateMember, LibraryScope, Member } from './contracts';
import {
  isAdminRole,
  roleDisplayName,
  summarizeAccountCounts,
  validateCreateMemberForm,
} from './helpers';
import { LibraryScopeSelector } from './LibraryScopeSelector';
import { MembersTable } from './MembersTable';
import { AccessEnforcementNotice, RoleSummary } from './RoleSummary';

interface CreateMemberViewProps {
  roles: AccountRole[];
  capabilities: Capabilities;
  libraryCatalog: LibraryScope[];
  libraryError: string;
  existingMembers: Member[];
  total: number;
  adminCount: number;
  memberCount: number;
  currentAccountId: string | number | undefined;
  canManage: boolean;
  loading: boolean;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (payload: CreateMember) => Promise<boolean>;
}

export function CreateMemberView({
  roles,
  capabilities,
  libraryCatalog,
  libraryError,
  existingMembers,
  total,
  adminCount,
  memberCount,
  currentAccountId,
  canManage,
  loading,
  busy,
  error,
  onCancel,
  onSubmit,
}: CreateMemberViewProps) {
  const defaultRoleId = String((roles.find(role => !isAdminRole(role.name)) ?? roles[0])?.id ?? '');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState(defaultRoleId);
  const [scopes, setScopes] = useState<LibraryScope[]>([]);
  const [sendSetupEmail, setSendSetupEmail] = useState(capabilities.setup_email);
  const [setupTouched, setSetupTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [validationError, setValidationError] = useState('');

  useEffect(() => {
    if (!roleId && defaultRoleId) setRoleId(defaultRoleId);
  }, [roleId, defaultRoleId]);

  useEffect(() => {
    if (!setupTouched) setSendSetupEmail(capabilities.setup_email);
  }, [capabilities.setup_email, setupTouched]);

  const selectedRole = roles.find(role => String(role.id) === roleId);
  const adminSelected = isAdminRole(selectedRole?.name ?? '');
  const libraryUnavailableReason = !capabilities.library_permissions
    ? 'Workspace database migration is required before assigning library folder permissions.'
    : libraryError;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || loading || !canManage) return;
    const failure = validateCreateMemberForm({
      fullName,
      email,
      roleId,
      sendSetupEmail,
      password,
    });
    if (failure) {
      setValidationError(failure);
      return;
    }
    setValidationError('');
    const ok = await onSubmit({
      full_name: fullName.trim(),
      email: email.trim().toLowerCase(),
      role_id: Number(roleId),
      library_scopes: adminSelected ? [] : scopes,
      send_setup_email: sendSetupEmail,
      ...(sendSetupEmail ? {} : { password }),
    });
    if (ok) {
      setFullName('');
      setEmail('');
      setScopes([]);
      setPassword('');
    }
  }

  return (
    <div className={styles['stack']}>
      <nav className={styles['breadcrumb']} aria-label="Breadcrumb">
        <button type="button" className={styles['breadcrumb-btn']} onClick={onCancel}>
          Members
        </button>
        <span>/</span>
        <span>Create account</span>
      </nav>

      <div className={styles['split-create']}>
        <form className={styles['stack']} onSubmit={event => void handleSubmit(event)}>
          <div className={styles['card']}>
            <div className={styles['card-heading']}>
              <h2>Account details</h2>
              <p>Fields marked * are required.</p>
            </div>

            {validationError && (
              <div className={styles['inline-error']} role="alert">
                {validationError}
              </div>
            )}

            <div className={styles['field-block']}>
              <label className={styles['field-title']} htmlFor="member-full-name">
                Full name *
              </label>
              <input
                id="member-full-name"
                className={styles['text-input']}
                autoComplete="off"
                required
                maxLength={255}
                placeholder="e.g. Nguyen Van An"
                value={fullName}
                onChange={event => setFullName(event.target.value)}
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
                autoComplete="off"
                required
                maxLength={255}
                placeholder="name@heritage.example.com"
                value={email}
                onChange={event => setEmail(event.target.value)}
              />
            </div>

            <div className={styles['field-block']}>
              <span className={styles['field-title']} id="member-role-label">
                Role *
              </span>
              <div className={styles['role-cards']} role="group" aria-labelledby="member-role-label">
                {roles.map(role => {
                  const selected = roleId === String(role.id);
                  const isAdmin = isAdminRole(role.name);
                  return (
                    <button
                      key={role.id}
                      type="button"
                      aria-pressed={selected}
                      className={`${styles['role-choice']} ${selected ? styles['role-choice-active'] : ''}`}
                      onClick={() => setRoleId(String(role.id))}
                    >
                      <span className={styles['radio-dot']} />
                      <div>
                        <div className={styles['cell-primary']}>{roleDisplayName(role.name)}</div>
                        <div className={styles['cell-secondary']}>
                          {isAdmin
                            ? 'Manage the admin workspace, accounts, and knowledge settings.'
                            : 'Access the Heritage workspace and permitted document library.'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={styles['field-block']}>
              <span className={styles['field-title']}>Permitted library</span>
              <LibraryScopeSelector
                catalog={libraryCatalog}
                selected={scopes}
                isAdmin={adminSelected}
                disabled={busy}
                unavailableReason={libraryUnavailableReason}
                onChange={setScopes}
              />
            </div>

            <div className={styles['field-block']}>
              <span className={styles['field-title']}>Account setup</span>
              <label className={styles['checkbox-row']}>
                <input
                  type="checkbox"
                  className={styles['checkbox-input']}
                  checked={sendSetupEmail}
                  disabled={busy || !capabilities.setup_email}
                  onChange={event => {
                    setSetupTouched(true);
                    setSendSetupEmail(event.target.checked);
                  }}
                />
                <div className={styles['checkbox-copy']}>
                  <span className={styles['cell-primary']}>Send a secure password setup email</span>
                  <span className={styles['field-hint']}>
                    {capabilities.setup_email
                      ? 'Sends a single-use 24-hour link so the member chooses their own password.'
                      : 'Email delivery requires SMTP and FRONTEND_URL configured on the backend; use an initial password below.'}
                  </span>
                </div>
              </label>

              {!sendSetupEmail && (
                <div className={styles['field-block']}>
                  <label className={styles['field-title']} htmlFor="member-password">
                    Initial password *
                  </label>
                  <input
                    id="member-password"
                    type="password"
                    className={styles['text-input']}
                    autoComplete="new-password"
                    required
                    minLength={12}
                    maxLength={1024}
                    value={password}
                    onChange={event => setPassword(event.target.value)}
                  />
                  <span className={styles['field-hint']}>
                    Minimum 12 characters. Share it securely with the member.
                  </span>
                </div>
              )}
            </div>

            <div className={styles['divider-section']}>
              <span className={styles['meta-label']}>Initial account status</span>
              <span>
                {sendSetupEmail
                  ? 'Pending setup · Password setup email will be sent'
                  : 'Active · Sign in with the initial password'}
              </span>
            </div>

            <div className={styles['header-actions']}>
              <button type="button" className={styles['btn']} disabled={busy} onClick={onCancel}>
                Cancel
              </button>
              <button
                type="submit"
                className={`${styles['btn']} ${styles['btn-primary']}`}
                disabled={busy || loading || !canManage || !roles.length}
              >
                {busy ? 'Creating…' : 'Create account'}
              </button>
            </div>
          </div>
        </form>

        <aside className={styles['card']}>
          <div className={styles['card-heading']}>
            <h2>Existing workspace accounts</h2>
            <p>{summarizeAccountCounts(total, adminCount, memberCount)}</p>
          </div>
          <MembersTable
            items={existingMembers}
            selectedId={null}
            currentAccountId={currentAccountId}
            canManage={canManage}
            loading={loading}
            busy={busy}
            error={error}
            lastActiveEnabled={capabilities.last_active}
            offset={0}
            limit={existingMembers.length || 20}
            total={total}
            hasMore={false}
            compact
            onSelect={() => {}}
            onToggleLock={() => {}}
            onPageChange={() => {}}
          />
          <p className={styles['field-hint']}>Showing {existingMembers.length} accounts from the current result page.</p>
          {selectedRole && <RoleSummary role={adminSelected ? 'admin' : 'member'} />}
          <AccessEnforcementNotice />
        </aside>
      </div>
    </div>
  );
}
