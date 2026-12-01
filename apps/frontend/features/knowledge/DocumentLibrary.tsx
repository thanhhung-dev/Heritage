"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { App, Dropdown, Tooltip } from "antd";
import { knowledgeError } from "../../services/knowledge.service";
import { DesignIcon } from "./DesignIcon";
import { FolderBrowser, KnowledgeBreadcrumbs } from "./FolderBrowser";
import { CreateFolderDialog, DeleteFileDialog } from "./FileDialogs";
import { UploadDocumentsModal } from "./UploadModal";
import { breadcrumbParts, documentHref, libraryHref, uploadHref } from "./folder-state";
import { formatFileSize } from "./file-policy";
import { KnowledgeFeedback } from "./KnowledgeFeedback";
import { useKnowledge } from "./KnowledgeProvider";
import { downloadKnowledgeFile } from "./knowledge-actions";
import { useKnowledgeFolder } from "./useKnowledgeFolder";
import type { KnowledgeFile } from "./types";
import { documentIndexLabel, useDocumentStates } from "./useDocumentStates";
import { useAdminAccess } from '@/features/admin/AdminShell';
import { DocumentReplacement } from './DocumentReplacement';
import styles from "./knowledge.module.css";

const pageSize = 10;
const advancedUnavailable = "Use the review queue and ingestion pages to filter registered document revisions.";

function formatFigmaDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function fileFolderLabel(root: string, key: string): string {
  const slash = key.lastIndexOf("/");
  if (slash === -1) return "All documents";
  const folderPrefix = key.slice(0, slash + 1);
  const parts = breadcrumbParts(root, folderPrefix);
  return parts.length ? parts.map(p => p.label).join(" / ") : "All documents";
}

export function DocumentLibrary() {
  const {can}=useAdminAccess();
  const query = useSearchParams();
  const router = useRouter();
  const { message } = App.useApp();
  const { root } = useKnowledge();
  const listing = useKnowledgeFolder(query.has("prefix") ? query.get("prefix")! : undefined);

  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (query.get("focus") === "search") searchInput.current?.focus(); }, [query]);
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [deleting, setDeleting] = useState<KnowledgeFile | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
    setSearch("");
    setSelectedKey(null);
  }, [listing.prefix]);

  const files = listing.page?.files;
  const preview = listing.page?.preview === true;
  const subFolders = useMemo(
    () => (listing.page?.folders ?? []).filter(folder =>
      folder.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
    ),
    [listing.page?.folders, search],
  );
  const filtered = useMemo(
    () => (files ?? []).filter(file => file.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())),
    [files, search],
  );

  useEffect(() => {
    if (!selectedKey && filtered.length > 0) {
      setSelectedKey(filtered[0].key);
    }
  }, [filtered, selectedKey]);

  const selected = files?.find(file => file.key === selectedKey) ?? null;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const shownPage = Math.min(page, totalPages);
  const visible = filtered.slice((shownPage - 1) * pageSize, shownPage * pageSize);
  const indexing = useDocumentStates(visible.map(file => file.key), listing.page);

  async function download(file: KnowledgeFile) {
    try {
      await downloadKnowledgeFile(file.key);
    } catch (e) {
      void message.error(knowledgeError(e));
    }
  }

  return (
    <section className={styles.page} aria-label="Document library">
      <header className={styles.header}>
        <div>
          <h1>Document library</h1>
          <p>Manage original files, metadata, review status, and ingestion in one place.</p>
        </div>
        <div className={styles.actions}>
          <Link className={styles.figmaBtn} href="/admin/documents"><DesignIcon name="library-Database" />Browse R2 files</Link>
          <button
            type="button"
            className={styles.figmaBtn}
            disabled={listing.loading || Boolean(listing.error) || !can('storage.manage')} onClick={() => setCreateOpen(true)}
          >
            Create folder
          </button>
          <button
            type="button"
            className={`${styles.figmaBtn} ${styles.figmaBtnPrimary}`}
            disabled={listing.loading || Boolean(listing.error) || !can('knowledge.upload','storage.upload')} onClick={() => setUploadOpen(true)}
          >
            Upload documents
          </button>
        </div>
      </header>

      <div className={`${styles.contextBar} ${preview ? styles.previewContext : ''}`}>
        <span className={styles.contextBadge}>{preview ? 'PREVIEW LIBRARY' : 'CLOUDFLARE R2'}</span>
        <span className={styles.contextText}>
          {preview ? 'Illustrative folders and files while the storage service is unavailable.' : <>Connected to bucket <code>{listing.page?.bucket ?? '?'}</code></>} · Prefix: <code>{listing.prefix || "/"}</code>
        </span>
        <Link href={uploadHref(listing.prefix)} className={styles.rowActionLink}>
          Open full upload page
        </Link>
      </div>

      <div className={styles.workspace}>
        <FolderBrowser prefix={listing.prefix} onSelect={prefix => router.push(libraryHref(prefix))} />

        <div className={styles.mainColumn}>
          <KnowledgeBreadcrumbs prefix={listing.prefix} />

          <div className={styles.toolbar}>
            <input
              type="search"
              ref={searchInput}
              className={styles.searchInput}
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search file names…"
              aria-label="Search loaded file names"
            />
            <Tooltip title={advancedUnavailable}>
              <Link href="/admin/review-queue" className={styles.filterPill} aria-label="Open review queue">
                <span>Review queue</span>
                <DesignIcon name="library-ChevronDown" />
              </Link>
            </Tooltip>
            <Tooltip title={advancedUnavailable}>
              <Link href="/admin/ingestion" className={styles.filterPill} aria-label="Open ingestion jobs">
                <span>Ingestion jobs</span>
                <DesignIcon name="library-ChevronDown" />
              </Link>
            </Tooltip>
            <div className={styles.toolbarSpacer} />
            <span className={styles.resultsNote}>
              {(listing.page?.folders.length ?? 0) > 0 ? `${listing.page?.folders.length ?? 0} folders · ` : ""}{files?.length ?? 0} documents loaded
            </span>
          </div>

          {listing.loading ? (
            <KnowledgeFeedback loading />
          ) : listing.error ? (
            <KnowledgeFeedback error={listing.error} retry={listing.refresh} />
          ) : (
            <>
              <div className={styles.figmaTable} role="table" aria-label="Documents">
                <div className={styles.figmaTableHeader} role="row">
                  <div className={styles.colCheck} role="columnheader" aria-label="Select document" />
                  <div className={styles.colFile} role="columnheader">File name</div>
                  <div className={styles.colFormat} role="columnheader">Format / size</div>
                  <div className={styles.colUpdated} role="columnheader">Updated / uploaded by</div>
                  <div className={styles.colReview} role="columnheader">Review</div>
                  <div className={styles.colIngestion} role="columnheader">Ingestion</div>
                  <div className={styles.colActions} role="columnheader">Actions</div>
                </div>

                {shownPage === 1 && subFolders.map(folder => (
                  <div
                    key={folder.prefix}
                    role="row"
                    className={styles.figmaTableRow}
                    onClick={() => router.push(libraryHref(folder.prefix))}
                    style={{ cursor: "pointer" }}
                  >
                    <div className={styles.colCheck} role="cell" />
                    <div className={styles.colFile} role="cell">
                      <div className={styles.fileIdentity}>
                        <DesignIcon name="library-FolderOpen" />
                        <div className={styles.fileIdentityText}>
                          <Link
                            href={libraryHref(folder.prefix)}
                            className={styles.fileIdentityTitle}
                            onClick={e => e.stopPropagation()}
                          >
                            {folder.name}/
                          </Link>
                          <span className={styles.fileIdentitySub}>
                            Folder · {folder.prefix}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className={styles.colFormat} role="cell">
                      <div className={styles.cellStack}>
                        <span className={styles.cellPrimary}>Folder</span>
                        <span className={styles.cellSecondary}>—</span>
                      </div>
                    </div>
                    <div className={styles.colUpdated} role="cell">
                      <div className={styles.cellStack}>
                        <span className={styles.cellPrimary}>—</span>
                        <span className={styles.cellSecondary}>R2 prefix</span>
                      </div>
                    </div>
                    <div className={styles.colReview} role="cell">
                      <span className={styles.cellSecondary}>—</span>
                    </div>
                    <div className={styles.colIngestion} role="cell">
                      <span className={styles.cellSecondary}>—</span>
                    </div>
                    <div className={styles.colActions} role="cell">
                      <div className={styles.rowActions} onClick={e => e.stopPropagation()}>
                        <Link href={libraryHref(folder.prefix)} className={styles.rowActionLink}>
                          Open folder
                        </Link>
                      </div>
                    </div>
                  </div>
                ))}

                {visible.length === 0 && (shownPage > 1 || subFolders.length === 0) ? (
                  <div className={styles.empty}>
                    <DesignIcon name="library-FolderOpen" />
                    <h2>{search ? "No matching files or folders" : "No files in this folder"}</h2>
                    <p className={styles.muted}>
                      {search
                        ? "No loaded file or folder names match your filter. Clear search or load more pages if available."
                        : "Open a folder from the sidebar or upload your first Markdown, TXT, or JSON file here."}
                    </p>
                  </div>
                ) : (
                  visible.map(file => {
                    const isSelected = file.key === selected?.key;
                    const ext = file.name.includes(".") ? file.name.split(".").pop()?.toUpperCase() : "FILE";
                    return (
                      <div
                        key={file.key}
                        role="row"
                        className={`${styles.figmaTableRow} ${isSelected ? styles.figmaTableRowSelected : ""}`}
                      >
                        <div className={styles.colCheck} role="cell">
                          <button
                            type="button"
                            className={`${styles.checkboxBtn} ${isSelected ? styles.checkboxBtnChecked : ""}`}
                            aria-label={`Select ${file.name}`}
                            aria-pressed={isSelected}
                            onClick={() => setSelectedKey(isSelected ? null : file.key)}
                          >
                            {isSelected && <DesignIcon name="library-Check" />}
                          </button>
                        </div>

                        <div className={styles.colFile} role="cell">
                          <div className={styles.fileIdentity}>
                            <DesignIcon name="library-FileText" />
                            <div className={styles.fileIdentityText}>
                              <Link href={documentHref("details", file.key)} className={styles.fileIdentityTitle}>
                                {file.name}
                              </Link>
                              <span className={styles.fileIdentitySub}>
                                {fileFolderLabel(root, file.key)} · {file.key}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className={styles.colFormat} role="cell">
                          <div className={styles.cellStack}>
                            <span className={styles.cellPrimary}>{ext}</span>
                            <span className={styles.cellSecondary}>{formatFileSize(file.size)}</span>
                          </div>
                        </div>

                        <div className={styles.colUpdated} role="cell">
                          <div className={styles.cellStack}>
                            <time dateTime={file.lastModified} className={styles.cellPrimary}>
                              {formatFigmaDate(file.lastModified)}
                            </time>
                            <span className={styles.cellSecondary}>R2 storage (UTC)</span>
                          </div>
                        </div>

                        <div className={styles.colReview} role="cell">
                          <Tooltip title={advancedUnavailable}>
                            <span className={styles.badges}>{indexing.loading?'Loading…':indexing.error?'Status unavailable':indexing.documents.find(doc=>doc.object_key===file.key)?.review_status?.replaceAll('_',' ')??'Not registered'}</span>
                          </Tooltip>
                        </div>

                        <div className={styles.colIngestion} role="cell">
                          <Tooltip title="Index state of the registered revision. Open document details to compare its ETag with current R2 content.">
                            <span className={styles.badges}>{indexing.loading ? "Loading…" : indexing.error ? "Status unavailable" : documentIndexLabel(indexing.documents.find(doc => doc.object_key === file.key))}</span>
                          </Tooltip>
                        </div>

                        <div className={styles.colActions} role="cell">
                          <div className={styles.rowActions}>
                            <Link href={documentHref("details", file.key)} className={styles.rowActionLink}>
                              View
                            </Link>
                            <button
                              type="button"
                              className={styles.rowActionLink}
                              onClick={() => void download(file)}
                            >
                              Download
                            </button>
                            <Dropdown
                              menu={{
                                items: [
                                  {
                                    key: "metadata", disabled: !can('knowledge.update'),
                                    label: "Edit metadata",
                                    onClick: () => router.push(documentHref("metadata", file.key)),
                                  },
                                  {
                                    key: "replace",
                                    label: "Replace file", disabled: !can('knowledge.upload','storage.upload'),
                                    onClick: () => router.push(documentHref("details", file.key)),
                                  },
                                  {
                                    key: "delete", disabled: !can('knowledge.delete','storage.delete'),
                                    label: "Delete file",
                                    danger: true,
                                    onClick: () => setDeleting(file),
                                  },
                                ],
                              }}
                            >
                              <button
                                type="button"
                                className={styles.rowActionLink}
                                aria-label={`More actions for ${file.name}`}
                              >
                                More
                              </button>
                            </Dropdown>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className={styles.pagination}>
                <span className={styles.muted}>
                  Showing {visible.length} of {filtered.length} loaded documents · All times UTC
                </span>
                <div className={styles.actions}>
                  <span className={styles.muted}>
                    Page {shownPage} of {totalPages}{listing.page?.nextContinuationToken ? "+" : ""}
                  </span>
                  <button
                    type="button"
                    className={styles.figmaBtn}
                    disabled={shownPage <= 1}
                    onClick={() => setPage(n => n - 1)}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className={styles.figmaBtn}
                    disabled={
                      listing.more ||
                      (shownPage * pageSize >= filtered.length && !listing.page?.nextContinuationToken)
                    }
                    onClick={() => {
                      if (shownPage * pageSize < filtered.length) setPage(n => n + 1);
                      else void listing.loadMore();
                    }}
                  >
                    {listing.more
                      ? "Loading…"
                      : shownPage * pageSize < filtered.length
                      ? "Next"
                      : listing.page?.nextContinuationToken
                      ? "Load more"
                      : "Next"}
                  </button>
                </div>
              </div>
            </>
          )}

          <div className={styles.panel}>
            <div className={styles.replacementHeader}>
              <div className={styles.panelHeading} style={{ flex: 1 }}>
                <h2>Replace original file</h2>
                <p>
                  {selected
                    ? `${selected.name} · ${formatFileSize(selected.size)} · ${fileFolderLabel(root, selected.key)}`
                    : "Select a document row above to inspect replacement options."}
                </p>
              </div>
              <DocumentReplacement document={indexing.documents.find(doc=>doc.object_key===selected?.key)} />
            </div>
            <p className={styles.muted}>
              Replacing a file creates a revision. Review and index the new revision before retiring its previous source.
            </p>
          </div>

          <div className={styles.notice}>
            <DesignIcon name="library-Info" />
            <div className={styles.noticeBody}>
              <p>
                Upload supports multiple Markdown (.md), TXT (.txt), or JSON (.json) files. New uploads are stored in Cloudflare R2 (<code>{listing.page?.bucket ?? '?'}</code>) only. Save metadata and request reindexing from RAG pipeline to add a source to the search index. Review is a separate workflow.
              </p>
            </div>
          </div>
        </div>
      </div>

      <CreateFolderDialog
        prefix={listing.prefix}
        open={createOpen}
        close={() => setCreateOpen(false)}
        created={listing.refresh}
      />
      <UploadDocumentsModal
        prefix={listing.prefix}
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
      />
      <DeleteFileDialog
        file={deleting}
        close={() => setDeleting(null)}
        deleted={listing.refresh}
      />
    </section>
  );
}
