'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { KnowledgeProvider } from '@/features/knowledge/KnowledgeProvider';
import styles from '@/features/knowledge/knowledge.module.css';
export default function DocumentsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const bucketBrowser = pathname.replace(/\/$/, '') === '/admin/documents';
  return <div className={styles.chrome}>{bucketBrowser ? children : <KnowledgeProvider>{children}</KnowledgeProvider>}</div>;
}
