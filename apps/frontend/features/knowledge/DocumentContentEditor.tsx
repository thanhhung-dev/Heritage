'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, Input, Modal, Spin } from 'antd';
import { adminApi, jsonBody } from '@/features/admin/api';
import { useAdminAccess } from '@/features/admin/AdminShell';
import type { DocumentRecord } from '@/features/admin/types';
import { ApiError } from '@/lib/api';
import styles from './knowledge.module.css';

interface SourceContent {
  document_id: string; key: string; filename: string; content: string;
  content_type: string; size_bytes: number; etag: string; revision: number;
}
const MAX_BYTES = 128 * 1024;

export function DocumentContentEditor({ document, filename }: { document?: DocumentRecord; filename: string }) {
  const { can } = useAdminAccess(), router = useRouter(), inputId = useId();
  const controller = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false), [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [source, setSource] = useState<SourceContent | null>(null), [draft, setDraft] = useState(''), [error, setError] = useState('');
  useEffect(() => () => controller.current?.abort(), []);
  const editable = /\.(txt|md|html|json)$/i.test(filename);
  if (!editable || !can('knowledge.read', 'storage.read', 'knowledge.update', 'knowledge.upload', 'storage.upload')) return null;
  const bytes = new TextEncoder().encode(draft).length;
  async function edit() {
    if (!document) return;
    controller.current?.abort();
    const current = new AbortController(); controller.current = current;
    setOpen(true); setLoading(true); setError(''); setSource(null); setDraft('');
    try {
      const result = await adminApi<SourceContent>(`/documents/${document.id}/content`, { signal: current.signal });
      if (current.signal.aborted) return;
      if (result.document_id !== document.id || result.key !== document.object_key || typeof result.content !== 'string'
        || !Number.isSafeInteger(result.revision) || typeof result.etag !== 'string') throw new Error('The server returned a different document. Reload its current revision.');
      setSource(result); setDraft(result.content);
    } catch (failure) {
      if (!current.signal.aborted) setError(failure instanceof ApiError && failure.status === 404
        ? 'Content editing is not available on this server yet. The current Backend must be deployed first.'
        : failure instanceof Error ? failure.message : 'Unable to read the source.');
    } finally { if (!current.signal.aborted) setLoading(false); }
  }
  async function save() {
    if (!document || !source || saving || !bytes || bytes > MAX_BYTES || draft === source.content) return;
    setSaving(true); setError('');
    try {
      const saved = await adminApi<DocumentRecord>(`/documents/${document.id}/content`, { method: 'PUT',
        ...jsonBody({ content: draft, expected_revision: source.revision, expected_etag: source.etag }) });
      setOpen(false);
      router.replace('/admin/documents/details?' + new URLSearchParams({ key: saved.object_key }));
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 409
        ? 'This document changed while you were editing. Your draft is kept here; copy it before reloading the current source.'
        : failure instanceof Error ? failure.message : 'Unable to save this source.');
    } finally { setSaving(false); }
  }
  return <><Button disabled={!document || document.status === 'processing'} title={!document ? 'Save this source’s metadata to register it before editing content.' : undefined} onClick={() => void edit()}>Edit content</Button>
    <Modal title={`Edit content · ${filename}`} width={880} open={open} onCancel={() => { if (!saving) { controller.current?.abort(); setOpen(false); } }}
      onOk={() => void save()} okText="Save new revision" confirmLoading={saving} closable={!saving} maskClosable={!saving}
      cancelButtonProps={{ disabled: saving }} okButtonProps={{ disabled: loading || !source || !bytes || bytes > MAX_BYTES || draft === source?.content }}>
      <div className={styles.contentEditor}>
        <Alert type="info" title="Saving creates a new source revision. Review and index the revision before publishing the corrected knowledge." />
        {loading && <div role="status"><Spin /> Reading source…</div>}
        {error && <Alert type="error" title={error} role="alert" />}
        {source && <><label htmlFor={inputId}>Source text · revision {source.revision}</label>
          <Input.TextArea id={inputId} value={draft} onChange={event => setDraft(event.target.value)} disabled={saving} autoSize={{ minRows: 12, maxRows: 24 }} spellCheck={false} />
          <p className={bytes > MAX_BYTES ? styles.contentLimitError : styles.muted} aria-live="polite">{bytes.toLocaleString()} / {MAX_BYTES.toLocaleString()} UTF-8 bytes</p>
        </>}
      </div>
    </Modal>
  </>;
}
