'use client';
import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Progress, Tag, Tooltip } from 'antd';
import { Check, FileText, FolderOpen, RotateCcw, Upload, X } from 'lucide-react';
import { breadcrumbParts, documentHref } from './folder-state';
import { LibraryFolderTree } from './LibraryFolderTree';
import { formatFileSize } from './file-policy';
import { useKnowledge } from './KnowledgeProvider';
import { UploadDropzone, uploadPercent, uploadStateLabel, useUploadEntries } from './UploadControls';
import styles from './library-workspace.module.css';

export function UploadDocumentsModal({ prefix, open, onClose }: { prefix: string; open: boolean; onClose: () => void }) {
  const { root } = useKnowledge(), { queue, entries } = useUploadEntries();
  const [validationErrors, setValidationErrors] = useState<string[]>([]), [destination, setDestination] = useState(prefix);
  const [choosingFolder, setChoosingFolder] = useState(false);
  useEffect(() => { if (open) { setDestination(prefix); setChoosingFolder(false); setValidationErrors([]); } }, [open, prefix]);
  const folderEntries = entries.filter(entry => entry.folder === destination);
  const active = folderEntries.some(entry => ['preparing', 'uploading', 'verifying'].includes(entry.state));
  const queued = folderEntries.filter(entry => entry.state === 'queued');
  const stored = folderEntries.filter(entry => entry.state === 'stored' && entry.object);
  const latest = stored.at(-1)?.object;
  const bytes = folderEntries.reduce((sum, entry) => sum + entry.file.size, 0);
  const destinationLabel = ['All documents', ...breadcrumbParts(root, destination).map(part => part.label)].join(' / ');
  const close = () => { if (!active) onClose(); };
  return <Modal title="Upload documents" open={open} onCancel={close} width={680} className={styles.uploadModal} destroyOnHidden
    closable={!active} maskClosable={!active} keyboard={!active}
    footer={<div className={styles.uploadFooter}>
      <span className={styles.muted}>{folderEntries.length} {folderEntries.length === 1 ? 'file' : 'files'} · {formatFileSize(bytes)}</span>
      <div className={styles.previewActions}>
        <Button disabled={active} onClick={close}>{stored.length && !queued.length ? 'Done' : 'Cancel'}</Button>
        {latest && !active && !queued.length ? <Button type="primary" href={documentHref('metadata', latest.key)} onClick={close}>Add metadata</Button>
          : <Button type="primary" loading={active} disabled={active || !queued.length} icon={<Upload size={15} />} onClick={() => queue?.start(queued.map(entry => entry.id))}>
            {active ? 'Uploading…' : queued.length ? `Upload ${queued.length} ${queued.length === 1 ? 'file' : 'files'}` : 'Upload files'}
          </Button>}
      </div>
    </div>}>
    <div className={styles.uploadBody}>
      <div className={styles.destination}><FolderOpen size={21} color="#b98932" /><div className={styles.destinationText}><span>UPLOAD DESTINATION</span><strong>{destinationLabel}</strong></div>
        <Button type="text" size="small" disabled={active} onClick={() => setChoosingFolder(value => !value)}>{choosingFolder ? 'Close' : 'Change'}</Button></div>
      {choosingFolder && <div className={styles.uploadPicker}><LibraryFolderTree prefix={destination} onSelect={folder => { setDestination(folder); setChoosingFolder(false); }} /></div>}
      <UploadDropzone folder={destination} variant="modal" disabled={entries.some(entry => ['preparing', 'uploading', 'verifying'].includes(entry.state))} onErrors={setValidationErrors} />
      {validationErrors.length > 0 && <Alert type="error" showIcon title="Some files could not be added" description={<ul>{validationErrors.map((error, index) => <li key={index}>{error}</li>)}</ul>} />}
      {folderEntries.length > 0 && <>
        <div className={styles.uploadFooter}><strong>Selected files</strong><span className={styles.muted}>{active ? 'Uploading to R2…' : `${stored.length} of ${folderEntries.length} stored`}</span></div>
        <div className={styles.uploadList} aria-live="polite">{folderEntries.map(entry => <div className={styles.uploadRow} key={entry.id}>
          <div className={styles.uploadRowTop}><span className={styles.entryIcon}><FileText size={18} /></span><div className={styles.entryText}><strong title={entry.file.name}>{entry.file.name}</strong><span>{formatFileSize(entry.file.size)}</span></div>
            <Tag bordered={false} color={entry.state === 'stored' ? 'success' : entry.state === 'failed' ? 'error' : entry.state === 'cancelled' ? 'warning' : 'default'} icon={entry.state === 'stored' ? <Check size={12} /> : undefined}>{uploadStateLabel(entry.state)}</Tag>
            {['failed', 'cancelled'].includes(entry.state) && <Tooltip title="Retry upload"><Button type="text" size="small" icon={<RotateCcw size={14} />} aria-label={`Retry ${entry.file.name}`} onClick={() => queue?.retry(entry.id)} /></Tooltip>}
            {['queued', 'stored', 'failed', 'cancelled'].includes(entry.state) ? <Tooltip title="Remove from queue"><Button type="text" size="small" icon={<X size={15} />} aria-label={`Remove ${entry.file.name} from queue`} onClick={() => queue?.remove(entry.id)} /></Tooltip>
              : entry.state !== 'verifying' && <Button type="text" size="small" onClick={() => queue?.cancel(entry.id)}>Cancel</Button>}
          </div>
          {['uploading', 'verifying', 'stored'].includes(entry.state) && <Progress percent={uploadPercent(entry)} size="small" status={entry.state === 'stored' ? 'success' : 'active'} />}
          {entry.error && <Alert type="error" title={entry.error} />}
          {entry.object && <span className={styles.subtext}>Stored key: {entry.object.key}</span>}
        </div>)}</div>
      </>}
      <Alert type="info" showIcon title="Upload keeps files private" description="Files are saved to your R2 library. Add metadata, then review and index a source when it is ready for search." />
    </div>
  </Modal>;
}
