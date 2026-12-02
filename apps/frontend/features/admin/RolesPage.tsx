'use client';

import { useEffect, useState } from 'react';
import { useAdminAccess } from './AdminShell';
import { memberClient } from './members/client';
import { opsAdminClient } from './ops/client';
import type { RoleRecord } from './types';
import styles from './figma-ops.module.css';
import { AdminIcon } from './AdminIcon';

const DEFAULT_PERMISSIONS = [
  'admin.access',
  'dashboard.read',
  'knowledge.read',
  'knowledge.upload',
  'knowledge.update',
  'knowledge.delete',
  'review.read',
  'review.submit',
  'review.decide',
  'ingestion.read',
  'ingestion.run',
  'ingestion.cancel',
  'heritage.read',
  'heritage.manage',
  'heritage.publish',
  'scene.read',
  'scene.manage',
  'camera.read',
  'highlight.read',
  'highlight.create',
  'highlight.update',
  'audio.read',
  'audio.manage',
  'member.read',
  'member.manage',
  'role.read',
  'role.manage',
  'audit.read',
];

const DEMO_ROLES: RoleRecord[] = [
  {
    id: 1,
    name: 'SUPER_ADMIN',
    configured: true,
    permissions: DEFAULT_PERMISSIONS,
  },
  {
    id: 2,
    name: 'KNOWLEDGE_MANAGER',
    configured: true,
    permissions: [
      'admin.access',
      'dashboard.read',
      'knowledge.read',
      'knowledge.upload',
      'knowledge.update',
      'review.read',
      'review.decide',
      'ingestion.read',
      'ingestion.run',
      'audit.read',
    ],
  },
  {
    id: 3,
    name: 'CONTENT_EDITOR',
    configured: true,
    permissions: [
      'admin.access',
      'heritage.read',
      'heritage.manage',
      'scene.read',
      'scene.manage',
      'camera.read',
      'highlight.read',
      'highlight.create',
      'highlight.update',
      'audio.read',
      'audio.manage',
    ],
  },
];

export default function RolesPage() {
  const { can } = useAdminAccess();
  const [roles, setRoles] = useState<RoleRecord[]>(DEMO_ROLES);
  const [registry, setRegistry] = useState<string[]>(DEFAULT_PERMISSIONS);
  const [isDemo, setIsDemo] = useState(true);
  const [selectedId, setSelectedId] = useState<number>(2);
  const [draftGrants, setDraftGrants] = useState<string[]>(DEMO_ROLES[1].permissions);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [rolesRes, permsRes] = await Promise.all([
          opsAdminClient.listRoles(),
          opsAdminClient.listPermissions(),
        ]);
        if (!active) return;
        setRoles(rolesRes);
        setRegistry(permsRes);
        setIsDemo(false);
        if (rolesRes[0]) {
          setSelectedId(rolesRes[0].id);
          setDraftGrants(rolesRes[0].permissions);
        }
      } catch {
        try {
          const dbRoles = await memberClient.roles();
          if (!active || !dbRoles.length) return;
          const mappedRoles: RoleRecord[] = dbRoles.map(r => ({
            id: r.id,
            name: r.name,
            configured: true,
            permissions: r.name.toUpperCase() === 'ADMIN' ? DEFAULT_PERMISSIONS : ['heritage.read', 'knowledge.read'],
          }));
          setRoles(mappedRoles);
          setIsDemo(false);
          setSelectedId(mappedRoles[0].id);
          setDraftGrants(mappedRoles[0].permissions);
        } catch {
          if (active) setIsDemo(true);
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const selected = roles.find(r => r.id === selectedId) ?? roles[0] ?? null;
  const permissionGroups = Array.from(new Set(registry.map(permission => permission.split('.')[0])));

  function selectRole(role: RoleRecord) {
    setSelectedId(role.id);
    setDraftGrants(role.permissions);
    setNotice('');
  }

  function toggleGrant(perm: string) {
    setDraftGrants(prev =>
      prev.includes(perm) ? prev.filter(p => p !== perm) : [...prev, perm]
    );
  }

  async function handleSavePermissions() {
    if (!selected || busy || !can('role.manage') || selected.name === 'SUPER_ADMIN') return;
    setBusy(true);
    setNotice('');
    try {
      if (!isDemo) {
        await opsAdminClient.updateRolePermissions(selected.id, { permissions: draftGrants });
      }
      setRoles(prev =>
        prev.map(r => (r.id === selected.id ? { ...r, permissions: draftGrants } : r))
      );
      setNotice(`${isDemo ? 'Preview updated' : 'Saved'}: ${draftGrants.length} permissions for ${selected.name}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to save permissions. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles['page']} aria-label="Roles & permissions">
      <header className={styles['header']}>
        <div className={styles['header-copy']}>
          <h1>Roles &amp; permissions</h1>
          <p>
            Configure centralized RBAC policies. Changes apply immediately to assigned workspace
            accounts.
          </p>
        </div>
      </header>

      {isDemo && (
        <div className={styles['demo-bar']}>
          <span className={styles['demo-tag']}>DEMO DATA</span>
          <span className={styles['demo-desc']}>
            Preview mode · Policy changes apply to this preview only and reset on reload
          </span>
        </div>
      )}

      {notice && (
        <div className={styles['info-note']} role="status">
          <div className={styles['info-note-title']}>{notice}</div>
        </div>
      )}

      <div className={styles['table-box']}>
        <table className={styles['table']}>
          <thead>
            <tr>
              <th style={{ width: 220 }}>Role</th>
              <th style={{ width: 160 }}>Policy mode</th>
              <th>Granted permissions</th>
              <th style={{ width: 140 }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {roles.map(role => {
              const isSelected = selected?.id === role.id;
              return (
                <tr
                  key={role.id}
                  className={isSelected ? styles['row-selected'] : undefined}
                  onClick={() => selectRole(role)}
                >
                  <td>
                    <div className={styles['cell-primary']}>{role.name}</div>
                  </td>
                  <td>
                    <span className={styles['status-pill']}>
                      {role.configured ? 'Explicit grants' : 'Default policy'}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {role.permissions.slice(0, 6).map(perm => (
                        <span key={perm} className={styles['status-pill']}>
                          {perm}
                        </span>
                      ))}
                      {role.permissions.length > 6 && (
                        <span className={styles['cell-secondary']}>
                          +{role.permissions.length - 6} more
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    <button
                      type="button"
                      className={styles['row-action-btn']}
                      onClick={() => selectRole(role)}
                    >
                      {isSelected ? 'Editing' : 'Configure'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {selected && (
        <article className={styles['card']}>
          <div className={styles['header']}>
            <div className={styles['card-heading']}>
              <h2>Permissions · {selected.name}</h2>
              <p>{draftGrants.length} permissions granted</p>
            </div>
            {can('role.manage') && (
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-primary']}`}
                disabled={busy || selected.name === 'SUPER_ADMIN'}
                onClick={() => void handleSavePermissions()}
              >
                <AdminIcon name="roles" size={16} />{busy ? 'Saving…' : 'Save policy'}
              </button>
            )}
          </div>

          <div className={styles['permission-groups']}>
            {permissionGroups.map(group => <fieldset className={styles['permission-group']} key={group}>
              <legend>{group === 'admin' ? 'Workspace access' : group.replaceAll('_', ' ')}</legend>
              {registry.filter(permission => permission.split('.')[0] === group).map(permission => <label className={styles['permission-choice']} key={permission}>
                <input type="checkbox" disabled={busy || !can('role.manage') || selected.name === 'SUPER_ADMIN'}
                  checked={draftGrants.includes(permission)} onChange={() => toggleGrant(permission)} />
                <span>{permission.slice(permission.indexOf('.') + 1).replaceAll('_', ' ')}<small>{permission}</small></span>
              </label>)}
            </fieldset>)}
          </div>
        </article>
      )}
    </section>
  );
}
