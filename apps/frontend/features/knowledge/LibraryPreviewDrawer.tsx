'use client';
import { useEffect, useState } from 'react';
import { Alert, App, Button, Descriptions, Drawer, Empty, Skeleton, Tag, Tooltip } from 'antd';
import { ArrowUpRight, Copy, Download, FileText, Trash2 } from 'lucide-react';
import { useAdminAccess } from '@/features/admin/AdminShell';
import type { DocumentRecord } from '@/features/admin/types';
import { isAborted, knowledgeApi, knowledgeError } from '@/services/knowledge.service';
import { DocumentContentEditor } from './DocumentContentEditor';
import { DocumentReplacement } from './DocumentReplacement';
import { documentHref } from './folder-state';
import { formatFileSize } from './file-policy';
import { downloadKnowledgeFile } from './knowledge-actions';
import { libraryDate, libraryFileFormat } from './library-view';
import type { KnowledgeFile, KnowledgeObject, KnowledgePreview } from './types';
import styles from './library-workspace.module.css';

export function LibraryPreviewDrawer({ file, document, close, onDelete, onSaved }: {
  file: KnowledgeFile | null; document?: DocumentRecord; close: () => void; onDelete: (file: KnowledgeFile) => void; onSaved: () => void;
}) {
  const { can } = useAdminAccess(), { message } = App.useApp();
  const [object, setObject] = useState<KnowledgeObject | null>(null), [preview, setPreview] = useState<KnowledgePreview | null>(null);
  const [loading, setLoading] = useState(false), [previewLoading, setPreviewLoading] = useState(false);
  const [error, setError] = useState(''), [previewError, setPreviewError] = useState(''), [attempt, setAttempt] = useState(0);
  const key = file?.key;
  useEffect(() => {
    setObject(null); setPreview(null); setError(''); setPreviewError('');
    if (!key) return;
    const controller = new AbortController(); setLoading(true); setPreviewLoading(true);
    void knowledgeApi.object(key, controller.signal).then(value => { if (!controller.signal.aborted) setObject(value); })
      .catch(failure => { if (!controller.signal.aborted && !isAborted(failure)) setError(knowledgeError(failure)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    void knowledgeApi.preview(key, controller.signal).then(value => { if (!controller.signal.aborted) setPreview(value); })
      .catch(failure => { if (!controller.signal.aborted && !isAborted(failure)) setPreviewError(knowledgeError(failure)); })
      .finally(() => { if (!controller.signal.aborted) setPreviewLoading(false); });
    return () => controller.abort();
  }, [key, attempt]);
  const current = object?.key === key ? object : null, currentPreview = preview?.key === key ? preview : null;
  async function download() {
    if (!file) return;
    try { await downloadKnowledgeFile(file.key); } catch (failure) { void message.error(knowledgeError(failure)); }
  }
  return <Drawer title={<div className={styles.previewHeading}><div className={styles.entryIcon}><FileText size={21} /></div>
    <div><strong>{file?.name ?? 'File preview'}</strong><span className={styles.muted}>Document preview</span></div></div>}
    open={Boolean(file)} onClose={close} size={560} destroyOnHidden
    footer={file && <div className={styles.drawerFooter}>
      <Button danger icon={<Trash2 size={15} />} disabled={!can('knowledge.delete', 'storage.manage')} onClick={() => onDelete(file)}>Delete file</Button>
      <Button href={documentHref('details', file.key)} icon={<ArrowUpRight size={15} />}>Full details</Button>
    </div>}>
    <div className={styles.previewBody}>
      <div className={styles.previewActions}>
        <Button type="primary" icon={<Download size={15} />} onClick={() => void download()} disabled={!can('knowledge.read', 'storage.read')}>Download</Button>
        {current && <><DocumentContentEditor document={document} object={current} filename={current.name} navigateAfterSave={Boolean(document)} onSaved={() => { setAttempt(value => value + 1); onSaved(); }} />
          <DocumentReplacement document={document} file={current} onSaved={() => { setAttempt(value => value + 1); onSaved(); }} /></>}
      </div>
      {error && <Alert type="error" showIcon title="Could not load file" description={error} action={<Button size="small" onClick={() => setAttempt(value => value + 1)}>Retry</Button>} />}
      {loading ? <Skeleton active paragraph={{ rows: 4 }} /> : current && <Descriptions column={2} size="small" layout="vertical" items={[
        { key: 'format', label: 'Format', children: <Tag bordered={false}>{libraryFileFormat(current.name)}</Tag> },
        { key: 'size', label: 'File size', children: formatFileSize(current.size) },
        { key: 'modified', label: 'Modified (UTC)', children: libraryDate(current.lastModified), span: 2 },
        { key: 'location', label: 'Location', span: 2, children: <div className={styles.previewPath}>{current.key}
          <Tooltip title="Copy file path"><Button type="text" size="small" icon={<Copy size={13} />} aria-label="Copy file path" onClick={async () => {
            try { await navigator.clipboard.writeText(current.key); void message.success('File path copied'); } catch { void message.error('Could not copy this path. Select and copy it manually.'); }
          }} /></Tooltip></div> },
      ]} />}
      <section className={styles.previewSection}><h3>CONTENT PREVIEW</h3>
        {previewLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : currentPreview ? <pre className={styles.previewText}>{currentPreview.content}</pre>
          : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span className={styles.muted}>{previewError || 'No preview available.'}</span>}><Button onClick={() => void download()}>Download to view</Button></Empty>}
      </section>
      <Alert type="info" showIcon title="Changes stay in your library" description="Saving a file does not publish it to search. Use metadata, review and ingestion when the document is ready." />
    </div>
  </Drawer>;
}
