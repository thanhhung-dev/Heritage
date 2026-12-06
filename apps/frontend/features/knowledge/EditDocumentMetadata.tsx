"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Alert, App, Tooltip } from "antd";
import { ragApi, type LibraryDocument, type MetadataWrite } from "../../services/rag.service";
import { ApiError } from "../../lib/api";
import { isAborted, knowledgeApi, knowledgeError } from "../../services/knowledge.service";
import { DesignIcon } from "./DesignIcon";
import { KnowledgeTopPath } from "./FolderBrowser";
import { libraryHref } from "./folder-state";
import { formatFileSize } from "./file-policy";
import { downloadKnowledgeFile } from "./knowledge-actions";
import { KnowledgeFeedback } from "./KnowledgeFeedback";
import { useKnowledge } from "./KnowledgeProvider";
import { useAdminSession } from "./useAdminSession";
import type { KnowledgeObject } from "./types";
import styles from "./knowledge.module.css";

function parentFolderPrefix(root: string, key: string): string {
  const slashIndex = key.lastIndexOf("/");
  if (slashIndex === -1) return root;
  const candidate = key.slice(0, slashIndex + 1);
  return candidate.startsWith(root) ? candidate : root;
}

import { DocumentWorkflow } from './DocumentWorkflow';



export function EditDocumentMetadata() {
  const query = useSearchParams();
  const { message } = App.useApp();
  const { root } = useKnowledge();
  const { user } = useAdminSession();
  const key = query.get("key") ?? "";

  const [objectData, setObject] = useState<KnowledgeObject | null>(null);
  const object = objectData?.key === key ? objectData : null;
  const [resolvedKey, setResolvedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  const [registered, setRegistered] = useState<LibraryDocument | null>(null);
  const [title, setTitle] = useState(""), [region, setRegion] = useState<MetadataWrite["region"]>(null);
  const [sourceType, setSourceType] = useState<MetadataWrite["source_type"]>(null), [sourceUrl, setSourceUrl] = useState("");
  const [saving, setSaving] = useState(false), [saveError, setSaveError] = useState("");
  const pending = useRef(false), currentKey = useRef(key); currentKey.current = key;

  useEffect(() => {
    if (!key) {
      setObject(null);
      setLoading(false);
      setResolvedKey(key);
      setError(new ApiError("Select a document key to inspect metadata.", 422));
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    setSaveError("");
    void Promise.all([knowledgeApi.object(key, controller.signal), ragApi.document(key, controller.signal)])
      .then(([result, document]) => {
        if (!controller.signal.aborted) {
          setObject(result);
          setRegistered(document);
          setTitle(document?.title ?? result.name.replace(/\.[^.]+$/, ""));
          setRegion((document?.region ?? null) as MetadataWrite["region"]);
          setSourceType((document?.source_type ?? null) as MetadataWrite["source_type"]);
          setSourceUrl(document?.source_url ?? "");
          setResolvedKey(key);
          setLoading(false);
        }
      })
      .catch(err => {
        if (!isAborted(err) && !controller.signal.aborted) {
          setObject(null);
          setResolvedKey(key);
          setError(err);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [key, attempt]);

  const folderPrefix = parentFolderPrefix(root, key);
  const ext = object?.name.includes(".") ? object.name.split(".").pop()?.toUpperCase() : "FILE";
  const viewerName = user?.display_name || user?.username || "Administrator";

  async function saveMetadata() {
    if (!object || pending.current || !title.trim()) return;
    const requestedKey = object.key;
    pending.current = true; setSaving(true); setSaveError("");
    try {
      const saved = await ragApi.saveMetadata({ key: requestedKey, title: title.trim(), region, source_type: sourceType,
        source_url: sourceUrl.trim() || null, expected_revision: registered?.revision ?? 0, expected_etag: object.etag });
      if (currentKey.current === requestedKey) { setRegistered(saved); void message.success("Metadata saved. Reindex this revision from RAG pipeline."); }
    } catch (err) { if (currentKey.current === requestedKey) setSaveError(err instanceof Error ? err.message : "Metadata could not be saved."); }
    finally { pending.current = false; setSaving(false); }
  }

  async function handleViewOriginal() {
    if (!key) return;
    try {
      await downloadKnowledgeFile(key);
    } catch (e) {
      void message.error(knowledgeError(e));
    }
  }

  return (
    <section className={styles.page} aria-label="Edit document metadata">
      <KnowledgeTopPath
        prefix={folderPrefix}
        fileLabel={object?.name || key || "Document"}
        current="Edit metadata"
      />

      <header className={styles.header}>
        <div>
          <h1>Edit document metadata</h1>
          <p>
            {object
              ? object.name
              : "Inspect storage metadata and editorial fields"}
          </p>
        </div>
        <div className={styles.actions}>
          {object && (
            <>
              <button type="button" className={styles.figmaBtn} onClick={() => void handleViewOriginal()}>
                View original
              </button>
            </>
          )}
        </div>
      </header>

      <div className={styles.contextBar}>
        <span className={styles.contextBadge}>CLOUDFLARE R2</span>
        <span className={styles.contextText}>
          Original file properties · Versioned metadata · Source review
        </span>
      </div>

      {loading || resolvedKey !== key ? (
        <KnowledgeFeedback loading />
      ) : error || !object ? (
        <KnowledgeFeedback error={error} retry={() => setAttempt(n => n + 1)} />
      ) : (
        <>
          <DocumentWorkflow document={registered} />

          <div className={styles.twoColumnsMetadata}>
            <div className={styles.mainColumn} style={{ gap: 20 }}>
              <div className={styles.panel}>
                <div className={styles.panelHeading}>
                  <h2>Document metadata</h2>
                  <p>Save a title and optional citation metadata for the exact R2 object revision.</p>
                </div>

                <div className={styles.fieldGroup}>
                  <div className={styles.fieldRow}>
                    <label htmlFor="doc-meta-title">Document title *</label>
                    <input className={styles.metadataInput} id="doc-meta-title" required maxLength={500} value={title} disabled={saving} onChange={event => setTitle(event.target.value)} />
                    <span className={styles.muted}>
                      {registered ? `Saved metadata revision ${registered.revision}.` : "Suggested from the filename. Save to register this document for indexing."}
                    </span>
                  </div>

                  <div className={styles.metaTwoCols}>
                    <div className={styles.fieldRow}>
                      <label htmlFor="doc-meta-region">Region</label>
                      <select className={styles.metadataInput} id="doc-meta-region" value={region ?? ""} disabled={saving} onChange={event => setRegion((event.target.value || null) as MetadataWrite["region"])}>
                        <option value="">Not provided</option><option value="hue">Hue</option><option value="da_nang">Da Nang</option>
                      </select>
                    </div>

                    <div className={styles.fieldRow}>
                      <label htmlFor="doc-meta-type">Document type</label>
                      <select className={styles.metadataInput} id="doc-meta-type" value={sourceType ?? ""} disabled={saving} onChange={event => setSourceType((event.target.value || null) as MetadataWrite["source_type"])}>
                        <option value="">Not provided</option>{["official", "academic", "management", "press", "encyclopedia", "other"].map(value => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
                      </select>
                    </div>
                  </div>

                  <div className={styles.fieldRow}>
                    <label htmlFor="doc-meta-citation">Citation source URL</label>
                    <input className={styles.metadataInput} id="doc-meta-citation" type="url" maxLength={2048} value={sourceUrl} disabled={saving} onChange={event => setSourceUrl(event.target.value)} placeholder="https://source.example/document" />
                    <span className={styles.muted}>
                      Use the source document URL, not a temporary R2 download link.
                    </span>
                  </div>
                </div>

                <div className={styles.notice}>
                  <DesignIcon name="edit-metadata-Info" />
                  <div className={styles.noticeBody}>
                    <span className={styles.noticeTitle}>Save without submitting</span>
                    <p>
                      Saving metadata registers the source for reindexing. It does not change the original file or submit a review.
                    </p>
                  </div>
                </div>

                <div className={styles.dividerTop} style={{ flexDirection: "row", alignItems: "center", paddingTop: 16 }}>
                  <Link href={libraryHref(folderPrefix)} className={styles.figmaBtn}>
                    Cancel
                  </Link>
                  <div style={{ flex: 1 }} />
                  <button type="button" className={styles.figmaBtn} disabled={saving || !title.trim()} onClick={() => void saveMetadata()}>{saving ? "Saving…" : "Save metadata"}</button>
                  <Link href="/admin/review-queue" className={styles.figmaBtn}>Open review queue</Link>
                </div>
                {saveError && <Alert type="error" showIcon title={saveError} action={<button type="button" className={styles.figmaBtn} disabled={saving} onClick={() => setAttempt(n => n + 1)}>Reload metadata</button>} />}
              </div>

              <div className={styles.panel}>
                <div className={styles.panelHeading}>
                  <h2>Before submitting</h2>
                  <p>Required metadata checks before submitting a document revision for review.</p>
                </div>

                <div className={styles.checklistGrid}>
                  <div className={styles.checklistItem}>
                    <DesignIcon name="edit-metadata-CircleCheck" />
                    <div className={styles.checklistText}>
                      <span className={styles.checklistTitle}>Identify the document</span>
                      <span className={styles.checklistDesc}>Title, region, and type describe this revision.</span>
                    </div>
                  </div>
                  <div className={styles.checklistItem}>
                    <DesignIcon name="edit-metadata-CircleCheck" />
                    <div className={styles.checklistText}>
                      <span className={styles.checklistTitle}>Verify the source</span>
                      <span className={styles.checklistDesc}>Citation URL points to a permanent source address.</span>
                    </div>
                  </div>
                </div>

                <p className={styles.muted}>
                  Save the current source metadata, then submit this revision for review above.
                </p>
              </div>
            </div>

            <div className={styles.mainColumn} style={{ gap: 20 }}>
              <div className={styles.panel}>
                <div className={styles.panelHeading}>
                  <h2>Original file</h2>
                  <p>Read-only file properties · This form inspects metadata only.</p>
                </div>

                <div className={styles.metaStack}>
                  <div className={styles.metaField}>
                    <span className={styles.metaFieldLabel}>Original filename</span>
                    <span className={styles.metaFieldValue}>{object.name}</span>
                  </div>

                  <div className={styles.metaTwoCols}>
                    <div className={styles.metaField}>
                      <span className={styles.metaFieldLabel}>Format</span>
                      <span className={styles.metaFieldValue}>{ext} ({object.contentType})</span>
                    </div>
                    <div className={styles.metaField}>
                      <span className={styles.metaFieldLabel}>Size</span>
                      <span className={styles.metaFieldValue}>{formatFileSize(object.size)}</span>
                    </div>
                  </div>

                  <div className={styles.metaField}>
                    <span className={styles.metaFieldLabel}>Cloudflare R2 bucket</span>
                    <span className={styles.metaFieldValue}>{object.bucket}</span>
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
                      <span className={styles.metaFieldLabel}>Last updated (UTC)</span>
                      <span className={styles.metaFieldValue}>
                        {new Date(object.lastModified).toLocaleString("en-GB", {
                          timeZone: "UTC",
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </span>
                    </div>
                  </div>
                </div>

                <p className={styles.muted}>
                  Changing the region classifies the document; it does not move the stored R2 object.
                </p>
              </div>

              <div className={styles.panel}>
                <div className={styles.panelHeading}>
                  <h2>Editing permissions</h2>
                </div>
                <p style={{ fontSize: 14, lineHeight: "20px", color: "#201f1c" }}>
                  {viewerName} is viewing this object with verified Administrator access.
                </p>
                <p className={styles.muted}>
                  The backend verifies current administrator access, exact storage scope, the R2 ETag and metadata revision before saving.
                </p>
              </div>

              <div className={styles.notice}>
                <DesignIcon name="edit-metadata-Info" />
                <div className={styles.noticeBody}>
                  <span className={styles.noticeTitle}>Review is separate from indexing</span>
                  <p>
                    Submission requests an Admin decision. Approval alone does not publish the document. Chatbot availability requires successful ingestion and an Indexed state in OpenSearch.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
