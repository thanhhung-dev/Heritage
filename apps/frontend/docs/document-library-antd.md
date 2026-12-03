# Ant Design Document Library

The main `/admin/documents` workspace uses the existing Ant Design installation; no dependencies were added or upgraded. It continues to use the authenticated R2 API and the real `knowledge-heritage` bucket.

## User flow

- Browse folders with the lazy-loaded Ant Design Tree; open the Folders drawer on smaller screens. Long names stay on one line with a tooltip, including nested folders.
- Use the Table or grid view. File preview opens in a Drawer, leaving the current folder and search in place. Raw text edits refresh the preview without navigating away. Registered document revisions continue to open their resulting full details.
- Search loaded names without Vietnamese accents, including `đ`/`d`. Filter by item type, review or ingestion; sort by name, modified time or size. Counts and sizes explicitly describe loaded immediate children, not the entire bucket. Use Load more from R2 when pagination is available.
- Upload files or a whole folder with **Choose files** / **Choose folder**, or drag files and folders onto the same drop zone. The existing queue owns validation, transfer, retry, cancellation and completion verification. Invalid files are reported with their relative paths; valid files remain in the selection. Progress reflects the actual transfer. Supported types remain Markdown, TXT, JSON, HTML and PDF, up to 25 MiB per file.
- Create/rename folders with validated Form inputs. File/folder deletion uses a named confirmation with a clear warning. Populated folders and the bucket root remain protected by the existing server API.
- Download, edit content, replace files and open metadata/full details from the file actions or preview drawer. Preview renders plain text; it does not execute uploaded HTML or Markdown.
- A folder load failure has its own retry state and is never displayed as an empty folder. Returning from a download tab preserves the current folder, search and preview while the same account is reverified in the background.

No backend route, database schema or R2 credential configuration was changed for this redesign. Existing server configuration still applies; see the repository's `docs/admin-document-library-r2-2026-12-03.md` for R2 and registered-document deployment requirements.

## Main files

- `features/knowledge/DocumentLibrary.tsx`: main file manager, table/grid, filters, pagination and actions.
- `LibraryFolderTree.tsx`, `LibraryPreviewDrawer.tsx`: lazy folder navigation and file preview.
- `UploadControls.tsx`, `UploadModal.tsx`, `FileDialogs.tsx`: upload queue presentation and validated confirmations.
- `library-view.ts`, `library-workspace.module.css`: loaded-item filtering/sorting and responsive styles.
- `features/admin/AdminShell.tsx`, `use-admin-query.ts`: opt-in background identity revalidation for the same account. Normal authentication/account changes still reload access fully; failed verification still clears workspace access.

## Verification

### Folder upload follow-up

- The chosen folder's name and all nested directories are preserved under the selected upload destination. Two files with the same name in different subfolders remain separate objects. Directory drops read every batch returned by the browser, including directories with more than 100 entries.
- Empty folders are not uploaded by the directory picker; the drop flow reports skipped empty folders. Use **Create folder** for an empty directory. Unsupported, empty, oversized or invalid-path files are reported instead of silently uploaded or flattened. Existing R2 files are never overwritten by this flow.
- Review relative paths before starting. Wait for **Stored in R2** / **Upload complete — saved to R2**, then use **View uploaded files** to open the uploaded folder (or the selected destination for mixed selections). A successful completion is verified by the authenticated R2 endpoint before the UI publishes success. Reloading during an active transfer prompts before leaving; this is not a resumable upload across page reloads.
- Verified uploads invalidate cached ancestor listings and refresh the visible folder tree and contents. A full reload reads R2 with the existing `no-store` API policy; stored files do not depend on browser session state. Reopening the upload dialog clears completed queue rows while preserving unfinished files for retry.
- The modal body scrolls independently, keeping its footer available on desktop and mobile. The library layout stays unchanged.
- Integration with the latest `develop` uses its shared R2 client without closing it after individual upload, preview or download requests. A regression test covers parallel object requests and streamed downloads sharing that connection.

The follow-up passes **38 targeted tests**, TypeScript and targeted ESLint. `tests/knowledge-folder-upload.test.ts` verifies Unicode paths, traversal/key limits, directory batches, duplicate basenames, ancestor cache invalidation and completion verification. The browser regression additionally exercises the real directory input, native directory drag and drop, and full page reloads at the destination and nested folder; use `--write` only with the isolated local preview. These writes are restricted to generated `qa-library/codex-antd-*` prefixes and cleaned afterwards. Identity/database responses in that preview remain fixtures; object storage is real R2.

The implementation passed 34 targeted frontend tests (28 library/R2 and 6 authentication/session/middleware checks), TypeScript and targeted ESLint. Chrome tested the main UI at 1536 × 1000 and 390 × 844: table/grid switching, search and empty-state reset, a controlled folder-load failure, folder drawer, invalid folder form, multi-file upload with an invalid file in the same batch, safe preview, download with a byte comparison, inline text editing after returning from the download tab, cancelled/confirmed file deletion, and folder rename/delete via the row menu. The mutation checks used real R2 storage with an isolated identity fixture, wrote only to generated `qa-library/codex-antd-*` paths, removed those objects/markers afterwards, and reported no browser runtime exceptions.

Reproduce from `apps/frontend` with a dedicated test Chrome profile and the existing server-only R2 environment:

```powershell
# Development-only helper binds both servers to loopback. Identity/database responses are fixtures.
node tests/admin-library.preview.mjs

# Start dedicated Chrome separately with --remote-debugging-port=9233 and an isolated --user-data-dir.
# Default browser checks only read storage. --output is optional.
node tests/admin-library.browser.mjs --output C:\path\to\screenshots

# Explicitly opt into temporary object mutations and cleanup.
node tests/admin-library.browser.mjs --output C:\path\to\screenshots --write
```

Do not deploy the preview helper. It supplies a test identity, not a real dev API session. The browser script refuses non-loopback application origins and never prints server credentials or download tickets.

Ant Design references: [Table](https://ant.design/components/table/), [Tree](https://ant.design/components/tree/), [Upload](https://ant.design/components/upload/), [components overview](https://ant.design/components/overview/).
