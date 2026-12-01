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
| GET | `/api/admin/members?q=&cursor=&limit=100` | `{items, total, next_cursor}`; account ID cursor, maximum 200 per page |
| GET | `/api/admin/members/roles` | Actual `{id, name}` role catalog |
| POST | `/api/admin/members` | 201; `{email, username, password, role_id}` creates an active account |
| PATCH | `/api/admin/members/{id}` | `{expected_updated_at, role_id?, is_active?, username?, email?}` updates an account; expected timestamp is required but may be NULL for legacy rows |

Passwords require at least 12 characters and are stored as Argon2 hashes. API
responses exclude password hashes and token versions. Duplicate accounts and
stale updates return 409. Invalid roles/fields return 422. Role/access changes
increment the token version, permanently invalidating previous sessions even
after unlocking. An administrator cannot lock or change their own role, and
serialized mutations protect the last active administrator.

The create form supplies an initial password. Setup emails, folder-level grants,
and account deletion are not part of this contract.

## Schema and checks

With explicit user approval, the existing additive migrations
`2026-11-19_account_token_version.sql` and `2026-11-17_revoked_access_token.sql`
were applied to the local `heritagegraph` database on 2026-12-01. Account count
remained 14 before and after. A subsequent read-only call through the Members
service returned all 14 active accounts and the two existing roles.

```powershell
& 'C:/Capstone 1/.venv/Scripts/python.exe' -m unittest apps.backend.tests.test_admin_members
```

These seven tests use isolated SQLite storage, real password hashing, and ordinary
login requests. They cover authorization, response privacy, pagination, creation,
duplicate/invalid input, session invalidation, stale writes and self-protection.
Existing real account records are not used for mutation tests.

Frontend validation: TypeScript, lint, and the 11 Admin gate/middleware/session/
workspace tests passed. The broader backend auth run passed 30 of 31 tests; its
full-application import check is blocked by the environment's missing `redis`
package, outside the lightweight Members entry point.

An isolated Chrome run against the actual auth/Members routers and SQLite test
database also passed: Admin sign-in, create account, lock, reload persistence,
unlock, role assignment, and username/email search. At a 390px viewport the page
had no horizontal overflow (the account table scrolls inside its container).

## User-requested local administrator

On 2026-12-01, an additional local ADMIN account was explicitly requested and
provisioned through a transaction, using the existing database role and Argon2
password hashing. The account count increased from 14 to 15; existing accounts
were preserved. Login returned 200, authenticated Members access returned 200,
and the verification session was revoked after the check. Credentials are not
stored in this document or committed scripts.
