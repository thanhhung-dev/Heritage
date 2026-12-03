"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { App, Tooltip } from "antd";
import { ApiError } from "../../lib/api";
import { isAborted, knowledgeApi, knowledgeError } from "../../services/knowledge.service";
import { DesignIcon } from "./DesignIcon";
import { DeleteFileDialog } from "./FileDialogs";
import { KnowledgeTopPath } from "./FolderBrowser";
import { documentHref, libraryHref } from "./folder-state";
import { formatFileSize } from "./file-policy";
import { downloadKnowledgeFile } from "./knowledge-actions";
import { KnowledgeFeedback } from "./KnowledgeFeedback";
import { useKnowledge } from "./KnowledgeProvider";
import type { KnowledgeObject, KnowledgePreview } from "./types";
import styles from "./knowledge.module.css";
import { documentIndexLabel, useDocumentStates } from "./useDocumentStates";
import { useAdminAccess } from '@/features/admin/AdminShell';

function parentFolderPrefix(root: string, key: string): string {
  const slashIndex = key.lastIndexOf("/");
  if (slashIndex === -1) return root;
  const candidate = key.slice(0, slashIndex + 1);
  return candidate.startsWith(root) ? candidate : root;
}

import { DocumentWorkflow } from './DocumentWorkflow';
import { DocumentReplacement } from './DocumentReplacement';
import { DocumentContentEditor } from './DocumentContentEditor';
import { DocumentChunks } from './DocumentChunks';

const PREVIEW_PAGE_CHARS = 1800;

export function DocumentDetails() {
  const {can}=useAdminAccess();
  const query = useSearchParams();
  const router = useRouter();
  const { message } = App.useApp();
  const { root } = useKnowledge();
  const key = query.get("key") ?? "";

  const [objectData, setObject] = useState<KnowledgeObject | null>(null);
  const object = objectData?.key === key ? objectData : null;
  const indexing = useDocumentStates(object ? [object.key] : [], object);
  const registered = indexing.documents.find(doc => doc.object_key === key);
  const [resolvedKey, setResolvedKey] = useState<string | null>(null);
  const [objectLoading, setObjectLoading] = useState(true);
  const [objectError, setObjectError] = useState<unknown>();

  const [previewData, setPreview] = useState<KnowledgePreview | null>(null);
  const preview = previewData?.key === key ? previewData : null;
  const [previewLoading, setPreviewLoading] = useState(true);
  const [previewError, setPreviewError] = useState<unknown>();
  const [previewPage, setPreviewPage] = useState(1);

  const [attempt, setAttempt] = useState(0);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setDeleting(false);
    setPreviewPage(1);
    if (!key) {
      setObject(null);
      setObjectLoading(false);
      setResolvedKey(key);
      setObjectError(new ApiError("Select a document key to inspect details.", 422));
      setPreview(null);
      setPreviewLoading(false);
      return;
    }
    const controller = new AbortController();
    setObjectLoading(true);
    setObjectError(undefined);
    setPreviewLoading(true);
    setPreviewError(undefined);
    setPreview(null);

    void knowledgeApi.object(key, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) {
          setObject(result);
          setResolvedKey(key);
          setObjectLoading(false);
        }
      })
      .catch(err => {
        if (!isAborted(err) && !controller.signal.aborted) {
          setObject(null);
          setResolvedKey(key);
          setObjectError(err);
          setObjectLoading(false);
        }
      });

    void knowledgeApi.preview(key, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) {
          setPreview(result);
          setPreviewLoading(false);
        }
      })
      .catch(err => {
        if (!isAborted(err) && !controller.signal.aborted) {
          setPreview(null);
          setPreviewError(err);
          setPreviewLoading(false);
        }
      });

    return () => controller.abort();
  }, [key, attempt]);

  const folderPrefix = parentFolderPrefix(root, key);
  const previewStatus = previewError instanceof ApiError ? previewError.status : undefined;
  const ext = object?.name.includes(".") ? object.name.split(".").pop()?.toUpperCase() : "FILE";

  const previewPages = useMemo(() => {
    if (!preview) return [];
    const text = preview.content;
    if (!text.length) return [""];
    const pages: string[] = [];
    for (let i = 0; i < text.length; i += PREVIEW_PAGE_CHARS) {
      pages.push(text.slice(i, i + PREVIEW_PAGE_CHARS));
    }
    return pages;
  }, [preview]);

  const totalPreviewPages = Math.max(1, previewPages.length);
  const shownPreviewPage = Math.min(previewPage, totalPreviewPages);

  async function handleDownload() {
    if (!key) return;
    try {
      await downloadKnowledgeFile(key);
    } catch (e) {
      void message.error(knowledgeError(e));
    }
  }

  return (
    <section className={styles.page} aria-label="Document details">
      <KnowledgeTopPath
        prefix={folderPrefix}
        current={object?.name || key || "Document details"}
      />

      <header className={styles.header}>
        <div>
          <h1>Document details</h1>
          <p>
            {object
              ? object.name
              : key || "Inspect Cloudflare R2 object details"}
          </p>
        </div>
        <div className={styles.actions}>
          {object && (
            <>
              <button type="button" className={styles.figmaBtn} disabled={!can('knowledge.download','storage.download')} onClick={() => void handleDownload()}>
                View original
              </button>
              <button type="button" className={styles.figmaBtn} disabled={!can('knowledge.download','storage.download')} onClick={() => void handleDownload()}>
                Download file
              </button>
              <DocumentReplacement document={registered} file={object} onSaved={() => setAttempt(value => value + 1)} />
              <DocumentContentEditor document={registered} object={object} filename={registered?.filename || object.name} onSaved={() => setAttempt(value => value + 1)} />
            </>
          )}
        </div>
      </header>

      <div className={styles.contextBar}>
        <span className={styles.contextBadge}>CLOUDFLARE R2</span>
        <span className={styles.contextText}>
          Original source, editable revisions and indexing status
        </span>
      </div>

      {objectLoading || resolvedKey !== key ? (
        <KnowledgeFeedback loading />
      ) : objectError || !object ? (
        <KnowledgeFeedback error={objectError} retry={() => setAttempt(n => n + 1)} />
      ) : (
        <>
          <DocumentWorkflow document={registered} />

          <div className={styles.twoColumns}>
            <div className={styles.mainColumn} style={{ gap: 20 }}>
              <div className={styles.panel}>
                <div className={styles.replacementHeader}>
                  <div className={styles.panelHeading} style={{ flex: 1 }}>
                    <h2>Extracted text</h2>
                    <p className={styles.muted}>
                      {preview
                        ? `${preview.content.length.toLocaleString()} characters · ${totalPreviewPages} ${totalPreviewPages === 1 ? "page" : "pages"} · Raw UTF-8 preview from R2`
                        : "Raw UTF-8 text preview from R2"}
                    </p>
                  </div>
                  {preview && (
                    <div className={styles.actions}>
                      <span className={styles.muted}>
                        Page {shownPreviewPage} of {totalPreviewPages}
                      </span>
                      <button
                        type="button"
                        className={styles.figmaBtn}
                        disabled={shownPreviewPage <= 1}
                        onClick={() => setPreviewPage(p => p - 1)}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className={styles.figmaBtn}
                        disabled={shownPreviewPage >= totalPreviewPages}
                        onClick={() => setPreviewPage(p => p + 1)}
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>

                {previewLoading ? (
                  <KnowledgeFeedback loading />
                ) : preview ? (
                  <div className={styles.previewContainer}>
                    <pre className={styles.previewPre} aria-label="Raw UTF-8 text preview">
                      {previewPages[shownPreviewPage - 1] || "(Empty file)"}
                    </pre>
                    <p className={styles.muted}>
                      Rendered safely as plain text without executing HTML or Markdown · Source key: {object.key} · Page {shownPreviewPage}.
                    </p>
                  </div>
                ) : (
                  <div className={styles.error} role="alert">
                    <strong>
                      {previewStatus === 413
                        ? "File exceeds the 128 KiB preview size limit (HTTP 413)"
                        : previewStatus === 404
                        ? "Object not found for preview (HTTP 404)"
                        : previewStatus === 415 || previewStatus === 422
                        ? "Preview not supported for this content"
                        : "Preview unavailable"}
                    </strong>
                    <p>{knowledgeError(previewError)}</p>
                    <button type="button" className={styles.figmaBtn} disabled={!can('knowledge.download','storage.download')} onClick={() => void handleDownload()}>
                      Download file instead
                    </button>
                  </div>
                )}
              </div>

              <DocumentChunks key={registered?.id + ":" + registered?.revision} document={registered} />
            </div>

            <div className={styles.mainColumn} style={{ gap: 16 }}>
              <div className={styles.panel}>
                <div className={styles.replacementHeader}>
                  <h2>Metadata and original file</h2>
                  {can('knowledge.update') && <Link href={documentHref("metadata", object.key)} className={styles.rowActionLink}>Edit metadata</Link>}
                </div>

                <div className={styles.metaStack}>
                  <div className={styles.metaField}>
                    <span className={styles.metaFieldLabel}>Title</span>
                    <span className={styles.metaFieldValue}>{registered?.title || object.name.replace(/\.[^.]+$/, "")}</span>
                  </div>

                  <div className={styles.metaTwoCols}>
                    <div className={styles.metaField}>
                      <span className={styles.metaFieldLabel}>Region</span>
                      <span className={styles.metaFieldValue}>
                        {registered?.region || object.metadata?.["region"] || "Not provided"}
                      </span>
                    </div>
                    <div className={styles.metaField}>
                      <span className={styles.metaFieldLabel}>Document type</span>
                      <span className={styles.metaFieldValue}>
                        {registered?.source_type || object.metadata?.["document-type"] || "Not provided"}
                      </span>
                    </div>
                  </div>

                  <div className={styles.metaField}>
                    <span className={styles.metaFieldLabel}>Citation source URL</span>
                    <span className={styles.metaFieldValue}>{registered?.source_url || 'Not provided'}</span>
                  </div>

                  <div className={styles.dividerTop}>
                    <div className={styles.metaField}>
                      <span className={styles.metaFieldLabel}>Original file name</span>
                      <span className={styles.metaFieldValue}>{registered?.filename || object.name}</span>
                    </div>

                    <div className={styles.metaTwoCols}>
                      <div className={styles.metaField}>
                        <span className={styles.metaFieldLabel}>Format</span>
                        <span className={styles.metaFieldValue}>{ext}</span>
                      </div>
                      <div className={styles.metaField}>
                        <span className={styles.metaFieldLabel}>Size</span>
                        <span className={styles.metaFieldValue}>{formatFileSize(object.size)}</span>
                      </div>
                    </div>

                    <div className={styles.metaField}>
                      <span className={styles.metaFieldLabel}>R2 object key</span>
                      <span className={styles.metaFieldValue}>{object.key}</span>
                    </div>

                    <div className={styles.metaTwoCols}>
                      <div className={styles.metaField}>
                        <span className={styles.metaFieldLabel}>Uploaded by</span>
                        <span className={styles.metaFieldValue}>Not provided by R2 HEAD</span>
                      </div>
                      <div className={styles.metaField}>
                        <span className={styles.metaFieldLabel}>Updated (UTC)</span>
                        <span className={styles.metaFieldValue}>
                          {new Date(object.lastModified).toLocaleString("en-GB", {
                            timeZone: "UTC",
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </span>
                      </div>
                    </div>

                    <div className={styles.metaField}>
                      <span className={styles.metaFieldLabel}>ETag</span>
                      <span className={styles.metaFieldValue}>{object.etag || "—"}</span>
                    </div>
                  </div>
                </div>
                <div className={styles.dividerTop}>
                  <button type="button" className={`${styles.figmaBtn} ${styles.figmaBtnDanger}`} disabled={!can('knowledge.delete','storage.delete')} onClick={() => setDeleting(true)}>Delete file</button>
                </div>
              </div>

              <div className={styles.panel}>
                <div className={styles.panelHeading}>
                  <h2>Ingestion status & retry</h2>
                  <p>Use the pipeline workspace to schedule the registered revision and inspect job results.</p>
                </div>
                <p style={{ fontSize: 14, lineHeight: "17.5px", fontWeight: 500, color: "#201f1c" }}>
                  {indexing.loading ? "Loading index state…" : indexing.error ? "Index state unavailable" : documentIndexLabel(registered, object.etag)}
                </p>
                <p style={{ fontSize: 14, lineHeight: "20px", color: "#201f1c" }}>
                  {registered ? `Registered metadata revision ${registered.revision}. Reindexing creates a new job with a source ETag snapshot.` : "Save document metadata to register this source before requesting indexing."}
                </p>
                <div>
                  <Link href="/admin/rag" className={`${styles.figmaBtn} ${styles.figmaBtnPrimary}`}>Open RAG pipeline</Link>
                </div>
              </div>

              <div className={styles.notice}>
                <DesignIcon name="details-Info" />
                <div className={styles.noticeBody}>
                  <p>
                    R2 changes are saved to storage. Registered documents use the review and revision workflow before publishing changes to search.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      <DeleteFileDialog
        file={deleting && object ? object : null}
        close={() => setDeleting(false)}
        deleted={() => router.push(libraryHref(folderPrefix))}
      />
    </section>
  );
}
