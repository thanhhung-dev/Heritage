'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, Input, Modal, Spin } from 'antd';
import { adminApi, jsonBody } from '@/features/admin/api';
import { useAdminAccess } from '@/features/admin/AdminShell';
import type { DocumentRecord } from '@/features/admin/types';
import { ApiError } from '@/lib/api';
import { knowledgeApi, saveR2Text } from '@/services/knowledge.service';
import type { KnowledgeObject } from './types';
import styles from './knowledge.module.css';

interface SourceContent {
  document_id: string; key: string; filename: string; content: string;
  content_type: string; size_bytes: number; etag: string; revision: number;
}
const MAX_BYTES = 128 * 1024;

export function DocumentContentEditor({ document, filename, object, onSaved, navigateAfterSave = true }: { document?: DocumentRecord; filename: string; object?: KnowledgeObject; onSaved?: () => void; navigateAfterSave?: boolean }) {
  const { can } = useAdminAccess(), router = useRouter(), inputId = useId();
  const controller = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false), [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [source, setSource] = useState<SourceContent | null>(null), [draft, setDraft] = useState(''), [error, setError] = useState('');
  useEffect(() => () => controller.current?.abort(), []);
  const editable = /\.(txt|md|html|json)$/i.test(filename);
  if (!editable || !can('knowledge.read', 'storage.read', 'knowledge.update', 'knowledge.upload', 'storage.upload')) return null;
  const bytes = new TextEncoder().encode(draft).length;
  async function edit() {
    if (!document && !object) return;
    controller.current?.abort();
    const current = new AbortController(); controller.current = current;
    setOpen(true); setLoading(true); setError(''); setSource(null); setDraft('');
    try {
      const raw = !document && object ? await knowledgeApi.preview(object.key, current.signal) : null;
      const result = raw ? { document_id: '', key: raw.key, filename, content: raw.content,
        content_type: object!.contentType, size_bytes: raw.size, etag: raw.etag, revision: 0 }
        : await adminApi<SourceContent>(`/documents/${document!.id}/content`, { signal: current.signal });
      if (current.signal.aborted) return;
      if ((document && result.document_id !== document.id) || result.key !== (document?.object_key ?? object?.key) || typeof result.content !== 'string'
        || !Number.isSafeInteger(result.revision) || typeof result.etag !== 'string') throw new Error('The server returned a different document. Reload its current revision.');
      setSource(result); setDraft(result.content);
    } catch (failure) {
      if (!current.signal.aborted) setError(failure instanceof ApiError && failure.status === 404
        ? 'Content editing is not available on this server yet. The current Backend must be deployed first.'
        : failure instanceof Error ? failure.message : 'Unable to read the source.');
    } finally { if (!current.signal.aborted) setLoading(false); }
  }
  async function save() {
    if ((!document && !object) || !source || saving || !bytes || bytes > MAX_BYTES || draft === source.content) return;
    setSaving(true); setError('');
    try {
      const key = document ? (await adminApi<DocumentRecord>(`/documents/${document.id}/content`, { method: 'PUT',
        ...jsonBody({ content: draft, expected_revision: source.revision, expected_etag: source.etag }) })).object_key
        : (await saveR2Text(source.key, draft, source.etag)).key;
      setOpen(false);
      onSaved?.();
      if (navigateAfterSave) router.replace('/admin/documents/details?' + new URLSearchParams({ key }));
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 409
        ? 'This document changed while you were editing. Your draft is kept here; copy it before reloading the current source.'
        : failure instanceof Error ? failure.message : 'Unable to save this source.');
    } finally { setSaving(false); }
  }
  return <><Button disabled={(!document && !object) || document?.status === 'processing'} onClick={() => void edit()}>Edit content</Button>
    <Modal title={`Edit content · ${filename}`} width={880} open={open} onCancel={() => { if (!saving) { controller.current?.abort(); setOpen(false); } }}
      onOk={() => void save()} okText={document ? 'Save new revision' : 'Save to R2'} confirmLoading={saving} closable={!saving} maskClosable={!saving}
      cancelButtonProps={{ disabled: saving }} okButtonProps={{ disabled: loading || !source || !bytes || bytes > MAX_BYTES || draft === source?.content }}>
      <div className={styles.contentEditor}>
        <Alert type="info" title={document ? 'Saving creates a new source revision. Review and index the revision before publishing the corrected knowledge.' : 'Save changes to this R2 file. This does not publish or index the source. Concurrent changes are checked before saving.'} />
        {loading && <div role="status"><Spin /> Reading source…</div>}
        {error && <Alert type="error" title={error} role="alert" />}
        {source && <><label htmlFor={inputId}>{document ? `Source text · revision ${source.revision}` : 'Source text · current R2 file'}</label>
          <Input.TextArea id={inputId} value={draft} onChange={event => setDraft(event.target.value)} disabled={saving} autoSize={{ minRows: 12, maxRows: 24 }} spellCheck={false} />
          <p className={bytes > MAX_BYTES ? styles.contentLimitError : styles.muted} aria-live="polite">{bytes.toLocaleString()} / {MAX_BYTES.toLocaleString()} UTF-8 bytes</p>
        </>}
      </div>
    </Modal>
  </>;
}
