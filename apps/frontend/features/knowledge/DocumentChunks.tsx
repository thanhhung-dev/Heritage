'use client';
import { useState } from 'react';
import { Button, Empty, Space } from 'antd';
import { queryString } from '@/features/admin/api';
import { useAdminAccess } from '@/features/admin/AdminShell';
import { QueryState } from '@/features/admin/AdminPage';
import { useAdminQuery } from '@/features/admin/use-admin-query';
import type { DocumentRecord, Page } from '@/features/admin/types';
import styles from './knowledge.module.css';
export function DocumentChunks({ document }: { document?: DocumentRecord }) {
  const { can }=useAdminAccess(),[cursor,setCursor]=useState<string|null>(null);
  const query=useAdminQuery<Page<{id:string;text:string;passage_index?:number}>>(document && can('rag.read') ? `/documents/${document.id}/chunks`+queryString({cursor,limit:20}) : null);
  return <div className={styles.panel}><div className={styles.panelHeading}><h2>Chunks</h2><p>Indexed passages for this source.</p></div>
    {!document || !can('rag.read') ? <Empty description="Chunk inspection requires a registered document and RAG access." /> : <><QueryState {...query} />{query.data && <>
      {query.data.items.length ? query.data.items.map(row=><article key={row.id}><strong>Chunk {row.passage_index??row.id}</strong><pre className={styles.previewPre}>{row.text}</pre></article>) : <Empty description="No indexed chunks for this revision." />}
      <Space><Button disabled={!cursor} onClick={()=>setCursor(null)}>First page</Button><Button disabled={!query.data.next_cursor} onClick={()=>setCursor(query.data!.next_cursor)}>Next chunks</Button></Space>
    </>}</>}
  </div>;
}
