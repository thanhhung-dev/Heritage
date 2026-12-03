"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button, Upload } from 'antd';
import { CloudUpload, Files, FolderUp } from 'lucide-react';
import { UPLOAD_ACCEPT } from "./file-policy";
import { useKnowledge } from "./KnowledgeProvider";
import { formatEntryProgress, uploadPercent, uploadStateLabel, type UploadEntry } from "./upload-queue";
import { readDroppedUploads, type SelectedUpload } from './upload-selection';
import styles from "./library-workspace.module.css";

export { formatEntryProgress, uploadPercent, uploadStateLabel };

const emptyEntries: readonly UploadEntry[] = [];

export function useUploadEntries() {
  const { queue } = useKnowledge();
  const entries = useSyncExternalStore(
    listener => queue ? queue.subscribe(listener) : () => {},
    () => queue ? queue.getSnapshot() : emptyEntries,
    () => emptyEntries,
  );
  const summary = useMemo(() => ({
    total: entries.length,
    queued: entries.filter(e => e.state === "queued").length,
    active: entries.filter(e => ["preparing", "uploading", "verifying"].includes(e.state)).length,
    stored: entries.filter(e => e.state === "stored").length,
    failed: entries.filter(e => e.state === "failed").length,
    cancelled: entries.filter(e => e.state === "cancelled").length,
  }), [entries]);
  return { queue, entries, summary };
}

export function UploadDropzone({
  folder,
  variant = "modal",
  disabled = false,
  onErrors,
  onAdded,
  onReadingChange,
}: {
  folder: string;
  variant?: "modal" | "page";
  disabled?: boolean;
  onErrors?: (errors: string[]) => void;
  onAdded?: (count: number) => void;
  onReadingChange?: (reading: boolean) => void;
}) {
  const { queue } = useKnowledge();
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null), folderInput = useRef<HTMLInputElement>(null);
  const selectionId = useRef(0);
  useEffect(() => () => { selectionId.current += 1; }, []);
  useEffect(() => { onReadingChange?.(reading); }, [reading, onReadingChange]);
  const unavailable = disabled || !queue || reading;
  const add = (files: readonly SelectedUpload[], emptyFolders = 0) => {
    if (!queue || disabled) return;
    const errors = queue.addSelection(files, folder);
    if (emptyFolders) errors.push(`${emptyFolders} empty ${emptyFolders === 1 ? 'folder was' : 'folders were'} skipped. Create empty folders with Create folder.`);
    if (!files.length && !emptyFolders) errors.push('No files were found in this selection.');
    onErrors?.(errors);
    const added = Math.max(0, files.length - (errors.length - (emptyFolders ? 1 : 0)));
    if (added) onAdded?.(added);
  };
  const picked = (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []); input.value = '';
    if (files.length) add(files.map(file => ({ file, relativePath: file.webkitRelativePath || file.name })));
  };
  return (
    <div className={styles.uploadDragger} onDragOverCapture={event => { event.preventDefault(); }} onDropCapture={event => {
      event.preventDefault(); event.stopPropagation();
      if (unavailable) return;
      const id = ++selectionId.current;
      setReading(true); onErrors?.([]);
      void readDroppedUploads(event.dataTransfer).then(result => {
        if (selectionId.current === id) add(result.files, result.emptyFolders);
      }).catch(() => {
        if (selectionId.current === id) onErrors?.(['Unable to read this folder. Check file access, or use Choose folder.']);
      }).finally(() => { if (selectionId.current === id) setReading(false); });
    }}>
      <Upload.Dragger multiple accept={UPLOAD_ACCEPT} disabled={unavailable} showUploadList={false} fileList={[]}
        aria-label="Choose documents to upload" beforeUpload={(file, files) => {
          // Ant calls beforeUpload for each member of a selection. Queue the batch once.
          if (file === files[0] && !unavailable) {
            add(files.map(file => ({ file, relativePath: file.webkitRelativePath || file.name })));
          }
          return false; // Our authenticated R2 queue owns transfer, retry and cancellation.
        }}>
        <span className={styles.uploadIllustration}><CloudUpload size={27} /></span>
        <p className={styles.dropTitle}>Drag files or folders here</p>
        <p className={styles.dropHint}>Markdown, TXT, JSON, HTML or PDF · Up to 25 MiB per file<br />{reading ? 'Reading folder contents…' : 'Folder names and subfolders are preserved.'}</p>
      </Upload.Dragger>
      <div className={styles.uploadChoices}>
        <input ref={fileInput} type="file" multiple accept={UPLOAD_ACCEPT} hidden disabled={unavailable} aria-label="Select files" onChange={event => picked(event.currentTarget)} />
        <input ref={folderInput} type="file" multiple {...{ webkitdirectory: '', directory: '' }} hidden disabled={unavailable} aria-label="Select folder" onChange={event => picked(event.currentTarget)} />
        <Button icon={<Files size={15} />} disabled={unavailable} onClick={() => fileInput.current?.click()}>Choose files</Button>
        <Button icon={<FolderUp size={15} />} disabled={disabled || !queue} loading={reading} onClick={() => folderInput.current?.click()}>Choose folder</Button>
      </div>
      <p className={styles.selectionHint}>{variant === 'page' ? 'Choose files or a folder, then click Upload.' : 'Review your selection below, then click Upload.'} Empty folders are not included.</p>
    </div>
  );
}
