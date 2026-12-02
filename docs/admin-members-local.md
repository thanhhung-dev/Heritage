# Members: database integration

The Members screen (`/admin/members`) uses the existing PostgreSQL `account`
and `roles` tables. It has no sample-account fallback. `ADMIN` is displayed as
Admin and `USER` as Member; IDs and available assignments come from the database.
The existing Figma Members/Create member layout is retained. The timestamp column
is **Updated (UTC)**: `updated_at` does not represent last sign-in.

## Correct application data source

The user confirmed `https://dev-api.worldheritagea.tech/api` as the application
API on 2026-12-01. Admin must use that same API by default. The local override
`NEXT_PUBLIC_ADMIN_API_URL=http://127.0.0.1:8001/api` was removed from the active
frontend environment. The API, Chat and Heritage URLs all point to the confirmed
dev API; home content mode is `heritage`.

The earlier 14/15-account verification below used **a different local database**
at `127.0.0.1:5432/heritagegraph`. It does not verify the database shown by the user,
whose screenshot contains six accounts. No local accounts should be substituted
when the application API lacks an endpoint.

Live verification using ordinary Admin credentials against the confirmed API:

| Request | Result |
| --- | --- |
| POST `/api/admin/login` | 200 |
| GET `/api/auth/me` | 200, ADMIN account ID 1 |
| GET `/api/admin/members` | 404 |
| GET `/api/admin/members/roles` | 404 |
| POST `/api/admin/logout` | 204; verification session revoked |

The public OpenAPI contract likewise has no Members list/role catalog route.
Backend code for these routes is present in this repository and mounted in
`apps/backend/app.py`, but still needs deployment to the host serving the dev API.
An API URL alone does not grant server deployment access. The actual backend host
or deployment job is needed to complete that rollout; it has not been deployed
from this workspace. The frontend reports that missing capability instead of
showing a different database. No account data was changed in the dev database.

The real table screenshot also shows NULL `updated_at` values. Members responses
preserve those values, display "Not recorded", and require an explicit nullable
`expected_updated_at` on mutation. After an update records its timestamp, replaying
the old NULL version returns 409. This requires no schema migration.

## Optional local development (different data source)

From the repository root, using the project's Python environment:

```powershell
& 'C:/Capstone 1/.venv/Scripts/python.exe' -m apps.backend.members_app --port 8001
```

Only use this server when its database target has been explicitly verified.
The lightweight entry point loads the root `.env`, mounts the production auth and
Members routers, and skips embedding/inference startup. The normal backend also
mounts these Members routes. No migration runs automatically at startup.

For an intentionally separate local test environment only, in `apps/frontend/.env.local`:

```dotenv
NEXT_PUBLIC_ADMIN_API_URL=http://127.0.0.1:8001/api
```

Restart Next.js after changing this value. Sign in at `/admin/login` with an
existing ADMIN account from the same database. An older token issued by a different
backend may require signing in again. Public User requests continue to use
`NEXT_PUBLIC_API_URL`. To use a deployed backend with Members support, replace or
remove the Admin override. The lightweight server only provides auth and Members;
other Admin services still require the full matching backend.

## REST contract

All routes require a bearer token and verify the current database ADMIN role.
Responses use `Cache-Control: private, no-store`.

| Method | Route | Result |
| --- | --- | --- |
| GET | `/api/admin/members?q=&role_id=&status=&offset=0&limit=20&cursor=` | `{items, total, offset, has_more, admin_count, member_count, next_cursor}` (maximum 200 per page; enriches `full_name`, `last_active_at`, `library_scopes`, `setup_required`) |
| GET | `/api/admin/members/roles` | Actual `{id, name}` role catalog from PostgreSQL `roles` |
| GET | `/api/admin/members/capabilities` | `{workspace_ready, setup_email, library_permissions, last_active}` |
| GET | `/api/admin/members/libraries?prefix=` | R2 folder scopes `[{bucket, prefix, label}]` from `R2_KNOWLEDGE_BUCKET` |
| POST | `/api/admin/members` | 201 `MemberCreateOut`; supports `full_name`, `email`, `role_id`, `library_scopes`, and either `send_setup_email: true` or initial `password` (>= 12 chars); returns `setup_email_status` (`not_requested` \| `sent` \| `failed`) |
| PATCH | `/api/admin/members/{id}` | `{expected_updated_at, full_name?, email?, username?, role_id?, is_active?, library_scopes?}`; nullable `expected_updated_at` enforces optimistic concurrency |
| POST | `/api/admin/members/{id}/setup-email` | `{expected_updated_at}` invalidates unused setup tokens, issues a fresh 24h SHA-256 token, and sends `{status: "sent" \| "failed"}` |
| POST | `/api/auth/setup-password` | Public endpoint `{token, new_password}` (>= 12 chars) consuming the single-use token, setting Argon2 password, and clearing `setup_required` |
| GET | `/api/member-library/documents` | Lists documents permitted for the signed-in user (filtered by `member_library_grant`, unrestricted for `ADMIN`) |
| GET | `/api/member-library/documents/{document_id}/download-url` | Returns presigned R2 URL (10 min expiry) if permitted for the signed-in user |

Passwords require at least 12 characters and are stored as Argon2 hashes. API
responses exclude password hashes, raw setup tokens, and token versions.
Duplicate accounts and stale updates return 409. Invalid roles/fields/paths
return 422. Role, library grant, or access changes increment `token_version`,
permanently invalidating previous sessions even after unlocking. An administrator
cannot lock or change their own role, and serialized mutations (`pg_advisory_xact_lock`
on PostgreSQL) protect the last active administrator.

## Rollout checklist for `https://dev-api.worldheritagea.tech/api`

Until the updated backend is deployed to the server hosting
`https://dev-api.worldheritagea.tech/api`, `/admin/members` will honestly report
404 missing-endpoint errors without substituting mock or local accounts.

1. Deploy backend code from branch `feat/admin-tours-di-san-fe`.
2. Run the additive SQL migration on PostgreSQL (preserving existing `account` and `roles` rows):
   `apps/backend/migrations/2026-12-01_member_workspace.sql` (`member_workspace`, `member_library_grant`, `member_setup_token`).
3. Configure server environment variables for full Figma functionality:
   - `FRONTEND_URL=https://<your-frontend-origin>` (used for `/setup-password?token=...` links)
   - `R2_KNOWLEDGE_BUCKET`, `R2_ENDPOINT_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, optional `MEMBER_LIBRARY_ROOT_PREFIX`
   - SMTP credentials (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SENDER_EMAIL`) for setup invitation emails

## Schema and checks

```powershell
& 'C:/Capstone 1/.venv/Scripts/python.exe' -m unittest apps.backend.tests.test_admin_members apps.backend.tests.test_member_workspace
apps\frontend\node_modules\.bin\tsx.cmd --tsconfig apps/frontend/tsconfig.json --test apps/frontend/tests/admin-workspace.test.ts apps/frontend/tests/admin-members.test.ts
apps\frontend\node_modules\.bin\tsc.cmd --noEmit -p apps\frontend\tsconfig.json
```

Verified locally:
- **Backend**: `apps.backend.tests.test_admin_members` and `apps.backend.tests.test_member_workspace` — 12/12 tests passed in 5.833s with isolated SQLite, mocked R2 catalog/presign, mocked SMTP setup-link delivery, SHA-256 single-use token consumption, replay protection, resend invalidation, and `last_active_at` sign-in recording.
- **Frontend tests**: `apps/frontend/tests/admin-workspace.test.ts` and `apps/frontend/tests/admin-members.test.ts` — 9/9 tests passed in 480ms.
- **TypeScript**: `tsc --noEmit -p apps/frontend/tsconfig.json` exited with code 0 (zero errors).

## User-requested local administrator

On 2026-12-01, an additional local ADMIN account was explicitly requested and
provisioned through a transaction, using the existing database role and Argon2
password hashing. The account count increased from 14 to 15; existing accounts
were preserved. Login returned 200, authenticated Members access returned 200,
and the verification session was revoked after the check. Credentials are not
stored in this document or committed scripts.
