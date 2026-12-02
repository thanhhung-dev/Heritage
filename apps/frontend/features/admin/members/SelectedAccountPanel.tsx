'use client';

import { useEffect, useState } from 'react';
import styles from '../figma-ops.module.css';
import type { AccountRole, Capabilities, LibraryScope, Member, MemberChanges } from './contracts';
import {
  formatUtcTimestamp,
  isAdminRole,
  isMemberActive,
  memberDisplayName,
  memberStatusLabel,
  roleDisplayName,
  sameLibraryScopes,
} from './helpers';
import { LibraryScopeSelector } from './LibraryScopeSelector';

interface SelectedAccountPanelProps {
  member: Member;
  roles: AccountRole[];
  capabilities: Capabilities;
  libraryCatalog: LibraryScope[];
  libraryError: string;
  isSelf: boolean;
  canManage: boolean;
  busy: boolean;
  loading: boolean;
  onPatch: (member: Member, changes: MemberChanges, summary: string) => Promise<void>;
  onResendSetup: (member: Member) => Promise<void>;
}

export function SelectedAccountPanel({
  member,
  roles,
  capabilities,
  libraryCatalog,
  libraryError,
  isSelf,
  canManage,
  busy,
  loading,
  onPatch,
  onResendSetup,
}: SelectedAccountPanelProps) {
  const [draftName, setDraftName] = useState(member.full_name ?? '');
  const [draftEmail, setDraftEmail] = useState(member.email);
  const [draftRole, setDraftRole] = useState(String(member.role_id ?? ''));
  const [draftScopes, setDraftScopes] = useState<LibraryScope[]>(member.library_scopes);

  useEffect(() => {
    setDraftName(member.full_name ?? '');
    setDraftEmail(member.email);
    setDraftRole(String(member.role_id ?? ''));
    setDraftScopes(member.library_scopes);
  }, [member]);

  const active = isMemberActive(member);
  const status = memberStatusLabel(member);
  const adminAccount = isAdminRole(member.role);

  const savedName = (member.full_name ?? '').trim();
  const nextName = draftName.trim();
  const nextEmail = draftEmail.trim().toLowerCase();
  const nameChanged = capabilities.workspace_ready && nextName.length > 0 && nextName !== savedName;
  const emailChanged = nextEmail.length > 0 && nextEmail !== member.email.toLowerCase();
  const profileDirty = nameChanged || emailChanged;

  const roleDirty = Boolean(draftRole) && Number(draftRole) !== member.role_id;
  const scopesDirty = !adminAccount && !sameLibraryScopes(draftScopes, member.library_scopes);
  const libraryUnavailableReason = !capabilities.library_permissions
    ? 'Workspace database migration is required before saving library folder permissions.'
    : libraryError;

  async function saveProfile() {
    if (!profileDirty || busy || loading || !canManage) return;
    const changes: MemberChanges = {};
    if (nameChanged) changes.full_name = nextName;
    if (emailChanged) changes.email = nextEmail;
    await onPatch(member, changes, `Updated profile for ${nextName || member.username}.`);
  }

  return (
    <article className={styles['card']} aria-label="Selected account">
      <div className={styles['selected-header']}>
        <div className={styles['card-heading']}>
          <h2>Selected account</h2>
          <p>
            {memberDisplayName(member)} · {member.email}
            {isSelf ? ' · Your account' : ''}
          </p>
        </div>
        <div className={styles['header-actions']}>
          <span className={styles['status-pill']}>{roleDisplayName(member.role)}</span>
          <span
            className={`${styles['status-pill']} ${
              status === 'Active'
                ? styles['status-pill-ok']
                : status === 'Pending setup'
                  ? styles['status-pill-warn']
                  : styles['status-pill-muted']
            }`}
          >
            {status}
          </span>
        </div>
      </div>

      <div className={styles['selected-grid']}>
        <div className={styles['selected-section']}>
          <div className={styles['field-block']}>
            <label className={styles['field-title']} htmlFor="selected-full-name">
              Full name
            </label>
            <input
              id="selected-full-name"
              type="text"
              className={styles['text-input']}
              value={draftName}
              maxLength={255}
              placeholder={capabilities.workspace_ready ? 'Enter full name' : 'Requires workspace migration'}
              disabled={busy || loading || !canManage || !capabilities.workspace_ready}
              onChange={event => setDraftName(event.target.value)}
            />
          </div>

          <div className={styles['field-block']}>
            <label className={styles['field-title']} htmlFor="selected-email">
              Email address
            </label>
            <input
              id="selected-email"
              type="email"
              className={styles['text-input']}
              value={draftEmail}
              maxLength={255}
              disabled={busy || loading || !canManage}
              onChange={event => setDraftEmail(event.target.value)}
            />
          </div>

          <div className={styles['selected-actions']}>
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-primary']}`}
              disabled={busy || loading || !canManage || !profileDirty}
              onClick={() => void saveProfile()}
            >
              Save profile
            </button>
            <span className={styles['field-hint']}>
              Updated (UTC): {formatUtcTimestamp(member.updated_at)}
            </span>
          </div>
        </div>

        <div className={styles['selected-section']}>
          <div className={styles['field-block']}>
            <label className={styles['field-title']} htmlFor="assign-role-select">
              Assign role
            </label>
            <div className={styles['selected-actions']}>
              <select
                id="assign-role-select"
                className={styles['filter-select']}
                value={draftRole}
                disabled={busy || loading || !canManage || isSelf}
                onChange={event => setDraftRole(event.target.value)}
              >
                {!member.role_id && <option value="">No role assigned</option>}
                {roles.map(role => (
                  <option key={role.id} value={role.id}>
                    {roleDisplayName(role.name)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-primary']}`}
                disabled={busy || loading || !canManage || isSelf || !roleDirty}
                onClick={() =>
                  void onPatch(member, { role_id: Number(draftRole) }, `Updated role for ${memberDisplayName(member)}.`)
                }
              >
                Save role
              </button>
            </div>
          </div>

          <div className={styles['field-block']}>
            <span className={styles['field-title']}>Account access & setup</span>
            <div className={styles['selected-actions']}>
              <button
                type="button"
                className={styles['btn']}
                disabled={busy || loading || !canManage || isSelf}
                onClick={() =>
                  void onPatch(
                    member,
                    { is_active: !active },
                    `${active ? 'Locked' : 'Unlocked'} ${memberDisplayName(member)}.`,
                  )
                }
              >
                {active ? 'Lock account' : 'Unlock account'}
              </button>

              {member.setup_required && (
                <button
                  type="button"
                  className={styles['btn']}
                  disabled={busy || loading || !canManage || !capabilities.setup_email || !active}
                  onClick={() => void onResendSetup(member)}
                >
                  Resend setup email
                </button>
              )}
            </div>
            <span className={styles['field-hint']}>
              {isSelf
                ? 'Your own role and access status cannot be changed here.'
                : member.setup_required && !capabilities.setup_email
                  ? 'Setup email delivery requires SMTP and FRONTEND_URL on the backend.'
                  : 'Role, library, or access changes revoke existing bearer sessions.'}
            </span>
          </div>
        </div>
      </div>

      <div className={styles['divider-section']}>
        <span className={styles['field-title']}>Permitted library</span>
        <LibraryScopeSelector
          catalog={libraryCatalog}
          selected={draftScopes}
          isAdmin={adminAccount}
          disabled={busy || loading || !canManage}
          unavailableReason={libraryUnavailableReason}
          onChange={setDraftScopes}
        />
        {!adminAccount && capabilities.library_permissions && !libraryError && (
          <div className={styles['selected-actions']}>
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-primary']}`}
              disabled={busy || loading || !canManage || !scopesDirty}
              onClick={() =>
                void onPatch(
                  member,
                  { library_scopes: draftScopes },
                  `Updated permitted library for ${memberDisplayName(member)}.`,
                )
              }
            >
              Save libraries
            </button>
            <span className={styles['field-hint']}>
              Members only see documents inside their selected R2 folders.
            </span>
          </div>
        )}
      </div>
    </article>
  );
}
