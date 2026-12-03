# Ant Design Document Library

The main `/admin/documents` workspace uses the existing Ant Design installation; no dependencies were added or upgraded. It continues to use the authenticated R2 API and the real `knowledge-heritage` bucket.

## User flow

- Browse folders with the lazy-loaded Ant Design Tree; open the Folders drawer on smaller screens. Long names stay on one line with a tooltip, including nested folders.
- Use the Table or grid view. File preview opens in a Drawer, leaving the current folder and search in place. Raw text edits refresh the preview without navigating away. Registered document revisions continue to open their resulting full details.
- Search loaded names without Vietnamese accents, including `đ`/`d`. Filter by item type, review or ingestion; sort by name, modified time or size. Counts and sizes explicitly describe loaded immediate children, not the entire bucket. Use Load more from R2 when pagination is available.
- Upload several documents with Upload.Dragger. The existing queue owns validation, transfer, retry, cancellation and completion verification. Files are added once per selection; invalid files are reported together. Progress reflects the actual transfer. Supported types remain Markdown, TXT, JSON, HTML and PDF, up to 25 MiB per file.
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
