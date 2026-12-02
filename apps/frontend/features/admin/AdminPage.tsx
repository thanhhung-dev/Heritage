'use client';
import type { ReactNode } from 'react';
import { Alert, Button, Empty, Spin } from 'antd';
import styles from './admin.module.css';

export function AdminPage({ title, description, actions, children }: { title: string; description?: string; actions?: ReactNode; children: ReactNode }) {
  return <section className={styles['page']}><header className={styles['header']}><div><h1>{title}</h1>{description && <p>{description}</p>}</div><div className={styles['actions']}>{actions}</div></header>{children}</section>;
}
export function QueryState({ loading, error, reload }: { loading: boolean; error: Error | null; reload: () => void }) {
  if (loading) return <div className={styles['status']} role="status"><Spin description="Loading…"><div className={styles['spinner-space']} /></Spin></div>;
  if (error) return <Alert type="error" showIcon message="Unable to load data" description={error.message} action={<Button onClick={reload}>Retry</Button>} />;
  return null;
}
export function NoRecords() { return <Empty description="No records found" />; }
