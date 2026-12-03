# Document Library and private R2 storage

## Corrected connection

The main `/admin/documents` workspace now browses the **entire** `knowledge-heritage` bucket through authenticated same-origin Node routes. Tours continues to use the separate `heritage` bucket.

Previously the main library used the older backend `/admin/storage/entries` contract, which omitted `bucket` and defaulted to a configured ingestion prefix. The library's response validator therefore rejected successful listings. Errors also fell back to sample files, and unregistered R2 files could not be downloaded, edited or deleted. Those sample fallbacks have been removed from the library and document state services.

The deployed dev API OpenAPI was inspected on 2026-12-03: it exposes `/api/admin/documents` and legacy storage routes, but not the new registered source `/content` routes. Deploy the backend changes below together with the frontend for registered document editing/replacement.

## Server environment

The Next.js server needs these **server-only** variables in `apps/frontend/.env.local` or its process environment:

```dotenv
R2_ENDPOINT_URL=https://<account-id>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=<server-access-key>
R2_SECRET_ACCESS_KEY=<server-secret-key>
R2_KNOWLEDGE_BUCKET=knowledge-heritage
R2_HERITAGE_BUCKET=heritage
NEXT_PUBLIC_API_URL=https://dev-api.worldheritagea.tech/api
```

Do not prefix R2 credentials with `NEXT_PUBLIC_`. Restart Next.js after environment changes. The key must permit object reads/writes for the intended bucket. The API still verifies each Admin bearer token against the configured identity server; it does not trust browser-stored roles.

## HTTP and editing behavior

- `GET /api/admin/r2/entries?space=knowledge&prefix=...`: immediate child folders/files, original names and timestamps, bucket, opaque pagination cursor. Empty prefix means bucket root.
- `POST|PATCH|DELETE /api/admin/r2/folders`: create, rename and delete empty folders. Root and populated folders are protected; no recursive delete.
- `/api/admin/r2/library?action=object|preview|download&key=...`: real object metadata, bounded plain-text preview, or a ten-minute download capability. Download responses are attachments and keep the SDK connection open until the stream finishes/cancels.
- `POST ...?action=upload`: validates UTF-8 filename policy, type and 1 byte–25 MiB size; issues an actor/bucket/key-bound signed ticket. Upload, completion and download tickets are not interchangeable.
- `PUT ...?action=transfer&ticket=...`, `POST ...?action=complete&ticket=...`: authenticated server-proxied upload and R2 HEAD verification. Browser credentials never reach R2; bucket CORS is not required for this flow. Filenames are preserved. Duplicate names are rejected unless an explicit replacement matches the current ETag.
- `PUT ...?action=content&key=...`: edit unregistered Markdown/TXT/JSON/HTML files up to 128 KiB, conditional on the ETag read by the editor. HTML is displayed as text. Binary/larger sources can be replaced or downloaded.
- `DELETE ...?action=file&key=...`: checks the latest ETag and registered source protection. Registered documents delegate deletion to the backend, preserving its processing/index/reference checks. If the registration API cannot be checked, modifications fail with an error instead of bypassing protection. Raw R2 deletion is an individual object operation, not a transaction against external writers.

Unregistered R2 file changes do not publish to search. Registered source editing creates a **new object key and revision**, preserving the previous indexed object. The backend adds:

- `GET /api/admin/documents/{document_id}/content`
- `PUT /api/admin/documents/{document_id}/content` with `content`, `expected_revision`, `expected_etag`
- `PUT /api/admin/uploads/{upload_id}/content` for bounded authenticated replacement uploads, followed by the existing completion endpoint

The legacy upload response now includes `object_key`; legacy storage listings include `bucket`; JSON is supported by backend registration/upload verification. Existing backend registration/ingestion prefix restrictions remain separate from browsing the entire R2 bucket. No migration is required for these changes.

## Verification

- 26 targeted library frontend tests passed: identity/permissions, bucket mapping, error propagation, pagination/folder safety, Unicode upload, exact transfer size/type, signed ticket tampering/expiry/ownership, duplicate names, ETag conflict, registered source protection, download stream completion/cancellation/error cleanup, and absolute popup download navigation. The merged develop verification also passed 9 Studio tests (35 frontend tests total).
- 14 targeted backend knowledge API tests passed, including versioned source editing, old-object preservation, stale revision/R2 ETag rejection, processing protection and authenticated replacement upload. The full application import check was excluded because the local Python environment lacks the existing Redis dependency; no package was installed for this task.
- TypeScript (`tsc --noEmit --incremental false`), targeted ESLint and `git diff --check` passed after merging the current develop changes.
- Chrome tested the **main** Document Library against real `knowledge-heritage` storage, with an isolated test identity/API fixture: root folders, folder creation, Unicode file upload, text editing, stale edit rejection, replacement, signed download including the actual Download file button and downloaded byte comparison, file deletion, empty folder rename/delete. No browser exceptions. All writes used an isolated `qa-library/codex-library-*` prefix and all created objects/markers were removed. The live dev identity/database session was not used for these mutation tests.
- Real root listing matched the provided screenshot: `__knowledge_library_uploads__/`, `curated/`, `knowledge/`, `qa-library/`, `tour-context/`.

Existing data was not deleted or rewritten. No live database migration or server deployment was performed.
