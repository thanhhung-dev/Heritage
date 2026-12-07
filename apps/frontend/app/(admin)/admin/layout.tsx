import type { ReactNode } from 'react';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import AdminShell from '@/features/admin/AdminShell';
import styles from '@/features/admin/admin-shell.module.css';

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className={styles['admin-root']}>
      <AdminShell>{children}</AdminShell>
    </div>
  );
}
