"use client";

import { useMemo, useSyncExternalStore } from "react";
import { Upload } from 'antd';
import { CloudUpload } from 'lucide-react';
import { UPLOAD_ACCEPT } from "./file-policy";
import { useKnowledge } from "./KnowledgeProvider";
import { formatEntryProgress, uploadPercent, uploadStateLabel, type UploadEntry } from "./upload-queue";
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
}: {
  folder: string;
  variant?: "modal" | "page";
  disabled?: boolean;
  onErrors?: (errors: string[]) => void;
  onAdded?: (count: number) => void;
}) {
  const { queue } = useKnowledge();
  return (
    <div className={styles.uploadDragger}>
      <Upload.Dragger multiple accept={UPLOAD_ACCEPT} disabled={disabled || !queue} showUploadList={false} fileList={[]}
        aria-label="Choose documents to upload" beforeUpload={(file, files) => {
          // Ant calls beforeUpload for each member of a selection. Queue the batch once.
          if (file === files[0] && queue && !disabled) {
            const errors = queue.add(files, folder); onErrors?.(errors);
            const added = Math.max(0, files.length - errors.length); if (added) onAdded?.(added);
          }
          return false; // Our authenticated R2 queue owns transfer, retry and cancellation.
        }}>
        <span className={styles.uploadIllustration}><CloudUpload size={27} /></span>
        <p className={styles.dropTitle}>Drag files here or <span className={styles.dropLink}>{variant === 'page' ? 'choose files' : 'browse files'}</span></p>
        <p className={styles.dropHint}>Markdown, TXT, JSON, HTML or PDF · Up to 25 MiB per file<br />Select several files to upload them together.</p>
      </Upload.Dragger>
    </div>
  );
}
