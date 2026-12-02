'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { DashboardOutlined, FileTextOutlined, AuditOutlined, NumberOutlined, TeamOutlined, EyeOutlined, MenuOutlined, CloseOutlined } from '@ant-design/icons';
import { HeritageLogo } from '@/components/Logo/HeritageLogo';
import TourWorkspace from './TourWorkspace';
import styles from './tour-preview.module.css';

const navigation = [
  { label: 'Dashboard', href: '/admin', icon: <DashboardOutlined /> },
  { label: 'Heritage Tours', href: '/preview-tour-workspace', icon: <FileTextOutlined /> },
  { label: 'Pending review', href: '/admin/review-queue', icon: <AuditOutlined /> },
  { label: 'Ingestion', href: '/admin/ingestion', icon: <NumberOutlined /> },
];

/** Development preview only; real Admin routes retain their authentication guard. */
export default function TourWorkspacePreview({ children, homeHref = '/preview-tour-workspace' }: { children?: ReactNode; homeHref?: string }) {
  const [open, setOpen] = useState(false);
  return <div className={styles.shell}>
    <button type="button" className={styles.toggle} aria-label={open ? 'Close Admin menu' : 'Open Admin menu'} aria-expanded={open} aria-controls="preview-admin-sidebar" onClick={() => setOpen(current => !current)}>{open ? <CloseOutlined /> : <MenuOutlined />}</button>
    {open && <button type="button" className={styles.backdrop} aria-label="Close Admin menu" onClick={() => setOpen(false)} />}
    <aside id="preview-admin-sidebar" className={`${styles.sidebar} ${open ? styles.open : ''}`} onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
      <Link className={styles.brand} href={homeHref}><HeritageLogo size={24} /><strong>HERITAGE</strong></Link>
      <nav aria-label="Admin preview">
        <p>HERITAGE ADMIN</p>
        {navigation.map(item => <Link key={item.href} className={item.label === 'Heritage Tours' ? styles.active : undefined} href={item.label === 'Heritage Tours' ? homeHref : item.href} aria-current={item.label === 'Heritage Tours' ? 'page' : undefined} onClick={() => setOpen(false)}>{item.icon}{item.label}</Link>)}
        <p>ADMINISTRATION</p>
        <Link href="/admin/members"><TeamOutlined />Members</Link>
        <Link href="/admin/audit-log"><EyeOutlined />Activity log</Link>
      </nav>
      <div className={styles.support}><p>Support</p><Link href="/chat">Back to Chat</Link><Link href="/admin/login">Admin sign in</Link><p>Preview · Mock data</p></div>
    </aside>
    <main className={styles.content}>{children || <TourWorkspace />}</main>
  </div>;
}
