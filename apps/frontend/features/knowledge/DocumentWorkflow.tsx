'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Alert, Button, Space, Tag } from 'antd';
import { adminApi, jsonBody } from '@/features/admin/api';
import { useAdminAccess } from '@/features/admin/AdminShell';
import { QueryState } from '@/features/admin/AdminPage';
import { useAdminQuery } from '@/features/admin/use-admin-query';
import type { DocumentRecord, JobRecord } from '@/features/admin/types';
import styles from './knowledge.module.css';
export function DocumentWorkflow({ document }: { document?: DocumentRecord | null }) {
  const { can }=useAdminAccess(),query=useAdminQuery<{ revision:number;document_status:string;review_status:string;job:JobRecord|null }>(document ? `/documents/${document.id}/workflow` : null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function action() {
    if(!document || busy)return;setBusy(true);setError('');
    try { await adminApi('/reviews',{method:'POST',...jsonBody({document_id:document.id,expected_revision:document.revision})});query.reload(); }
    catch(failure){setError(failure instanceof Error?failure.message:'Unable to update workflow.');}
    finally{setBusy(false);}
  }
  if(!document)return <Alert type="info" message="Save document metadata to enable review and indexing." />;
  return <div className={styles.panel}><div className={styles.panelHeading}><h2>Review & ingestion</h2><p>Document revision {document.revision}</p></div><QueryState {...query} />
    {error && <Alert type="error" message={error} role="alert" />}{query.data && <><Space wrap><Tag>Review: {query.data.review_status.replaceAll('_',' ')}</Tag><Tag>Index: {query.data.document_status}</Tag>{query.data.job&&<Tag>Latest job: {query.data.job.state}</Tag>}</Space><Space wrap>
      {can('review.submit') && query.data.review_status==='not_submitted' && <Button loading={busy} onClick={()=>void action()}>Submit for review</Button>}
      {can('ingestion.run') && query.data.review_status==='approved' && <Link href="/admin/ingestion">Choose pipeline and index approved revision</Link>}
      {query.data.review_status==='changes_requested' && <span>Upload a corrected revision before resubmitting for review.</span>}
      {can('review.read') && <Link href="/admin/review-queue">Open review queue</Link>}{can('ingestion.read') && <Link href="/admin/ingestion">Open ingestion jobs</Link>}
    </Space></>}
  </div>;
}
