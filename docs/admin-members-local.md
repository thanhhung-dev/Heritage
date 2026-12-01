# Members: database integration

The Members screen (`/admin/members`) uses the existing PostgreSQL `account`
and `roles` tables. It has no sample-account fallback. `ADMIN` is displayed as
Admin and `USER` as Member; IDs and available assignments come from the database.
The existing Figma Members/Create member layout is retained. The timestamp column
is **Updated (UTC)**: `updated_at` does not represent last sign-in.

## Local development

From the repository root, using the project's Python environment:

```powershell
& 'C:/Capstone 1/.venv/Scripts/python.exe' -m apps.backend.members_app --port 8001
```

The lightweight entry point loads the root `.env`, mounts the production auth and
Members routers, and skips embedding/inference startup. The normal backend also
mounts these Members routes. No migration runs automatically at startup.

In `apps/frontend/.env.local`:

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
| PATCH | `/api/admin/members/{id}` | `{expected_updated_at, role_id?, is_active?, username?, email?}` updates an account |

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

These six tests use isolated SQLite storage, real password hashing, and ordinary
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
