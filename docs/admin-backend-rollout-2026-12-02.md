# Admin backend completion

The confirmed application API is `https://dev-api.worldheritagea.tech/api`.
Work starts at commit `977ed72` on `feat/admin-tours-di-san-fe`. The delivery target
is `origin/develop`; the user will run the deployment on the dev server.

## Scope

Complete the API and frontend workflows for Pending review, Ingestion, Members,
Activity log, Heritage information, Tour management, 3D Studio, Hotspots, Audio,
and Preview. Use existing account, heritage, scene, voice, interactive and R2
models. New persistence is additive, documented, and never created at startup.
The requested delivery is 90 substantive implementation/verification commits.

## Findings at baseline

- Reviews and audit screens have demo fallbacks; review decisions can appear
  successful even if the server rejects the request. These must be removed.
- Heritage writes, studio bundles and audio edits have local-draft fallbacks.
  A failed server write must remain an error, with the user's draft preserved.
- Members already has database-backed code, folder grants and setup invitations.
  It needs integration with workspace audit events and consistent capabilities.
- Scene ordering, 3D configuration and RAG pipelines already have services. Extend
  their current contracts and transaction rules instead of adding duplicate APIs.
- Audit, review, heritage write, voice-clip write and draft-preview endpoints
  remain absent from the documented deployed contract.
- Figma file `hyZGcP7zvicYLg3O7X2E2F` is identified, but MCP reports a Starter-plan
  call limit. Existing FE frames and `docs/admin-fe-be-contracts.md` are the
  implementation references until design access is available again.
- Cloudflare Access login is verified. SSH/database credentials have not been
  verified; this implementation does not depend on inventing server access.

## Implementation order

1. Shared validation, schema checks, audit persistence, and review lifecycle.
2. Ingestion queue visibility, cancellation/retry, approval guards and job UI.
3. Heritage information CRUD, publication validation and tour/scene management.
4. Studio versioning, asset ownership, hotspot/explore writes and audio/VTT.
5. Authenticated draft preview, Members audit and frontend removal of mock saves.
6. Isolated integration tests, API-contract checks, browser verification and a
   deployment/migration checklist before pushing the completed change.

## Operational boundaries

No deployed database migration, live-account edit, R2 deletion, or service restart
runs automatically. Mutation tests use isolated fixtures. New APIs verify the
current database role, reject stale edits, validate resource ownership, and
persist audit events in the same transaction as successful changes. API clients
do not retry writes or substitute a different database after errors.
