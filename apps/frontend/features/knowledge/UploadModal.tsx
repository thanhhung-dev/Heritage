'use client';
import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Progress, Tag, Tooltip } from 'antd';
import { Check, FileText, FolderOpen, RotateCcw, Upload, X } from 'lucide-react';
import { breadcrumbParts, libraryHref } from './folder-state';
import { LibraryFolderTree } from './LibraryFolderTree';
import { formatFileSize } from './file-policy';
import { useKnowledge } from './KnowledgeProvider';
import { UploadDropzone, uploadPercent, uploadStateLabel, useUploadEntries } from './UploadControls';
import styles from './library-workspace.module.css';

export function UploadDocumentsModal({ prefix, open, onClose, onViewUploaded }: { prefix: string; open: boolean; onClose: () => void; onViewUploaded?: (prefix: string) => void }) {
  const { root } = useKnowledge(), { queue, entries } = useUploadEntries();
  const [validationErrors, setValidationErrors] = useState<string[]>([]), [destination, setDestination] = useState(prefix);
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [reading, setReading] = useState(false);
  useEffect(() => {
    if (open) {
      setDestination(prefix); setChoosingFolder(false); setValidationErrors([]);
      // Completed files already live in the library. Start a fresh selection when
      // reopening; preserve unfinished files so users can resume/retry them.
      for (const entry of queue?.getSnapshot() ?? []) if (entry.state === 'stored') queue?.remove(entry.id);
    }
  }, [open, prefix, queue]);
  const folderEntries = entries.filter(entry => entry.destination === destination);
  const active = reading || entries.some(entry => ['preparing', 'uploading', 'verifying'].includes(entry.state));
  const queued = folderEntries.filter(entry => entry.state === 'queued');
  const stored = folderEntries.filter(entry => entry.state === 'stored' && entry.object);
  const complete = folderEntries.length > 0 && stored.length === folderEntries.length;
  const folderRoots = new Set(folderEntries.map(entry => entry.relativePath.includes('/') ? entry.relativePath.split('/')[0] : ''));
  const uploadedPrefix = folderRoots.size === 1 && !folderRoots.has('') ? destination + [...folderRoots][0] + '/' : destination;
  const bytes = folderEntries.reduce((sum, entry) => sum + entry.file.size, 0);
  const destinationLabel = ['All documents', ...breadcrumbParts(root, destination).map(part => part.label)].join(' / ');
  const close = () => { if (!active) onClose(); };
  return <Modal title="Upload documents" open={open} onCancel={close} width={680} className={styles.uploadModal} destroyOnHidden
    closable={!active} maskClosable={!active} keyboard={!active}
    footer={<div className={styles.uploadFooter}>
      <span className={styles.muted}>{folderEntries.length} {folderEntries.length === 1 ? 'file' : 'files'} · {formatFileSize(bytes)}</span>
      <div className={styles.previewActions}>
        <Button disabled={active} onClick={close}>{stored.length && !queued.length ? 'Done' : 'Cancel'}</Button>
        {complete && !active ? <Button type="primary" href={onViewUploaded ? undefined : libraryHref(uploadedPrefix)} onClick={() => { close(); onViewUploaded?.(uploadedPrefix); }}>View uploaded files</Button>
          : <Button type="primary" loading={active} disabled={active || !queued.length} icon={<Upload size={15} />} onClick={() => queue?.start(queued.map(entry => entry.id))}>
            {active ? 'Uploading…' : queued.length ? `Upload ${queued.length} ${queued.length === 1 ? 'file' : 'files'}` : 'Upload files'}
          </Button>}
      </div>
    </div>}>
    <div className={styles.uploadBody}>
      <div className={styles.destination}><FolderOpen size={21} color="#b98932" /><div className={styles.destinationText}><span>UPLOAD DESTINATION</span><strong>{destinationLabel}</strong></div>
        <Button type="text" size="small" disabled={active} onClick={() => setChoosingFolder(value => !value)}>{choosingFolder ? 'Close' : 'Change'}</Button></div>
      {choosingFolder && <div className={styles.uploadPicker}><LibraryFolderTree prefix={destination} onSelect={folder => { setDestination(folder); setChoosingFolder(false); }} /></div>}
      <UploadDropzone folder={destination} variant="modal" disabled={entries.some(entry => ['preparing', 'uploading', 'verifying'].includes(entry.state))} onErrors={setValidationErrors} onReadingChange={setReading} />
      {validationErrors.length > 0 && <Alert type="error" showIcon title="Some files could not be added" description={<ul>{validationErrors.map((error, index) => <li key={index}>{error}</li>)}</ul>} />}
      {folderEntries.length > 0 && <>
        <div className={styles.uploadFooter}><strong>Selected files</strong><span className={styles.muted}>{active ? 'Uploading to R2…' : `${stored.length} of ${folderEntries.length} stored`}</span></div>
        <div className={styles.uploadList} aria-live="polite">{folderEntries.map(entry => <div className={styles.uploadRow} key={entry.id}>
          <div className={styles.uploadRowTop}><span className={styles.entryIcon}><FileText size={18} /></span><div className={styles.entryText}><strong title={entry.relativePath}>{entry.file.name}</strong><span>{formatFileSize(entry.file.size)}</span>{entry.relativePath.includes('/') && <small className={styles.uploadRelativePath}>{entry.relativePath}</small>}</div>
            <Tag bordered={false} color={entry.state === 'stored' ? 'success' : entry.state === 'failed' ? 'error' : entry.state === 'cancelled' ? 'warning' : 'default'} icon={entry.state === 'stored' ? <Check size={12} /> : undefined}>{uploadStateLabel(entry.state)}</Tag>
            {['failed', 'cancelled'].includes(entry.state) && <Tooltip title="Retry upload"><Button type="text" size="small" icon={<RotateCcw size={14} />} aria-label={`Retry ${entry.relativePath}`} onClick={() => queue?.retry(entry.id)} /></Tooltip>}
            {['queued', 'stored', 'failed', 'cancelled'].includes(entry.state) ? <Tooltip title="Remove from queue"><Button type="text" size="small" icon={<X size={15} />} aria-label={`Remove ${entry.relativePath} from queue`} onClick={() => queue?.remove(entry.id)} /></Tooltip>
              : entry.state !== 'verifying' && <Button type="text" size="small" onClick={() => queue?.cancel(entry.id)}>Cancel</Button>}
          </div>
          {['uploading', 'verifying', 'stored'].includes(entry.state) && <Progress percent={uploadPercent(entry)} size="small" status={entry.state === 'stored' ? 'success' : 'active'} />}
          {entry.error && <Alert type="error" title={entry.error} />}
          {entry.object && <span className={styles.subtext}>Stored key: {entry.object.key}</span>}
        </div>)}</div>
      </>}
      {complete && <Alert type="success" showIcon title="Upload complete — saved to R2" description="Your files and folder structure are saved. They remain available when you reload the library." />}
      <Alert type="info" showIcon title="Upload keeps files private" description="Existing files are never overwritten. Wait for Stored in R2 before reloading. Add metadata when a source is ready for review and indexing." />
    </div>
  </Modal>;
}
