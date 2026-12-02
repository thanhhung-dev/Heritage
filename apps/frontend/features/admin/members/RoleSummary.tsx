import { AdminIcon } from '../AdminIcon';
import styles from '../figma-ops.module.css';

export function RoleSummary({ role }: { role: 'member' | 'admin' }) {
  const admin = role === 'admin';
  return <article className={styles['card']}>
    <div className={styles['card-heading']}>
      <h2>{admin ? 'Admin' : 'Member'}</h2>
      <p>{admin ? 'Workspace administration and account management.' : 'Access within assigned library folders.'}</p>
    </div>
    <p>{admin
      ? 'Manage workspace accounts, role assignments, document administration, and permitted libraries.'
      : 'Browse and download documents inside the library folders assigned to this account.'}</p>
    <p className={styles['field-hint']}>{admin
      ? 'Administrators have full knowledge library access. Your own role and access are protected.'
      : 'Members cannot manage accounts, assign roles, approve reviews, run ingestion, or delete workspace documents.'}</p>
  </article>;
}

export function AccessEnforcementNotice() {
  return <aside className={styles['info-note']}>
    <AdminIcon name="roles" size={18} />
    <div><strong>Access enforcement</strong><p className={styles['field-hint']}>The backend checks roles and library permissions on each request. Locking an account revokes its sessions; folder grants restrict access to library documents.</p></div>
  </aside>;
}
