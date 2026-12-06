import type { ReactNode } from 'react';
import { KnowledgeProvider } from '@/features/knowledge/KnowledgeProvider';
import styles from '@/features/knowledge/knowledge.module.css';

export default function DocumentsLayout({ children }: { children: ReactNode }) {
  return (
    <div className={styles.chrome}>
      <KnowledgeProvider>{children}</KnowledgeProvider>
    </div>
  );
}
