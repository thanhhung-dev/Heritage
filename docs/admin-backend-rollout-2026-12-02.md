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
2. Ingestion queue visibility, guarded retry, approval guards and job UI.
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


## Delivered API and persistence

All routes below use the existing database-backed Admin identity and the same API
origin as Users. No endpoint connects to a second database as a fallback.

| Area | REST routes under `/api/admin` | Write behavior |
| --- | --- | --- |
| Dashboard | `GET /dashboard` | Full SQL aggregates, current document revision review counts, real audit events |
| Reviews | `GET/POST /reviews`, `POST /reviews/{id}/decision`, `GET /documents/{id}/workflow` | Immutable submitted document snapshot, expected revision, one decision, same-transaction audit |
| Ingestion | `GET /rag/jobs`, `POST /rag/jobs/{id}/retry`, existing pipeline CRUD/reindex | Failed-job retry creates new history; worker checks current approval before reading R2 |
| Members | Existing `/members` list/create/patch/roles/libraries/setup-email | Actual accounts, library grants, session invalidation, last-admin protection and audit |
| Heritage | `/heritages` CRUD, `/{id}/publish`, `/{id}/readiness`, `/languages` | Timestamp conflicts, actual scene/model publication validation, database language IDs |
| Tours | `/heritages/{id}/scenes` CRUD/order and `GET /heritages/{id}/content` | Heritage-owned scenes, order conflicts, overview preserved, model/audio source flags |
| Assets | `POST /assets/uploads`, `POST /assets/uploads/{id}/complete` | Owned short-lived tickets, verified byte signatures, immutable staging-to-final copy |
| Studio | `GET/PUT /scenes/{id}/studio` | Expected signature; camera, lighting, explore bounds, hotspots and audio in one database transaction |
| Models/media | `POST /scenes/{id}/model-assets`, `POST /scenes/{id}/media`, `DELETE /scenes/{id}/media/{mediaId}` | Verified completed upload receipts; scene ownership; deletion removes association, retains R2 object |
| Audio | `GET/PUT /scenes/{id}/audio`, voice-clip POST/PUT, `POST /scenes/{id}/narrators` | All tracks, assigned narrator identities, stale-write protection and validated WebVTT in Heritage R2 |
| Preview | `GET /scenes/{id}/preview` | Actual saved unpublished tour payload; requires Admin; public routes remain published-only |
| Audit | `GET /audit-log` | Stable descending cursor, filters and bounded credential-redacted metadata |

The frontend preserves failed edits, reports real API errors, and does not claim
success using local mock saves. Preview shows the saved version; camera capture
reads the actual viewer pose through a same-origin, frame-checked message bridge.
Changing an editor value requires Save before the tour preview updates.

## Server rollout (run by the operator)

1. Pull `develop` and deploy FE and BE from the same commit. Point FE API, Chat API
   and Heritage API at `https://dev-api.worldheritagea.tech/api`.
2. Confirm the backend `DATABASE_URL` resolves to the intended `heritagegraph`
   server. Do not seed accounts or reset existing passwords.
3. Check existing migrations for account token version/revocation, knowledge
   storage, RAG pipelines, member workspace, scene camera paths and world-model
   flags. The new scene code uses `use_interior_model` and
   `use_ambient_audio_alt` from `2026-11-24_world_models.sql`.
4. Review and apply these additive SQL files in order with `psql -v ON_ERROR_STOP=1`
   against that confirmed database. None were run on the deployed database here:
   - `apps/backend/migrations/2026-12-02_admin_audit.sql`
   - `apps/backend/migrations/2026-12-02_admin_reviews.sql`
   - `apps/backend/migrations/2026-12-02_admin_assets.sql`
   - `apps/backend/migrations/2026-12-02_admin_scene_workspace.sql`
5. Configure `R2_KNOWLEDGE_BUCKET=knowledge-heritage`, the intended knowledge
   prefix, and `R2_HERITAGE_BUCKET=heritage`. Configure the existing R2 endpoint
   and access credentials through server secrets. Set
   `R2_HERITAGE_PUBLIC_BASE_URL` to the actual HTTPS media domain and include that
   domain in the existing asset allowlist. Configure R2 CORS for FE origins,
   signed PUT requests and public media/caption GET requests.
6. Ensure the existing durable RAG worker is running. Configure setup-email
   delivery if invitation actions are required; unsupported email configuration
   returns a visible error rather than pretending a message was sent.
7. Smoke-test Admin sign-in, Members list/edit, upload -> submit -> approve ->
   ingest, a draft heritage/scene, Studio save/reload, a temporary hotspot,
   narrator/audio/captions, and saved preview. Check corresponding audit events.
   Use disposable records and objects; retain existing production data.

## Validation and practical limits

- 81 targeted backend tests pass: reviews/audit, ingestion/worker/pipeline,
  heritage/assets, audio/WebVTT, Studio/preview/media/dashboard, Members/workspace,
  scenes and camera configuration. Tests use disposable SQLite and bounded fake
  storage transports, never the deployed accounts or R2 objects.
- 21 Admin frontend tests pass. TypeScript reports no errors. Targeted ESLint
  reports no errors; image previews retain the Next.js plain-img performance
  advisory because uploaded asset hosts are operator configured.
- Headless Chrome: actual fixture API login -> dashboard, Members, Tours, Studio,
  Audio and Audit; no uncaught JS errors or horizontal overflow at 1440 px.
  Dashboard also has no horizontal overflow at 390 px. Screenshots are local
  review artifacts outside the repository (`C:/Capstone 1/admin-preview`).
- Latest `origin/develop` was merged without conflicts; its chat changes are
  retained. No server restart, deployed migration, R2 deletion or real account
  mutation was performed.
- This is not a live dev-server acceptance test: the server must deploy the new
  endpoints and migrations first. Local full-app startup also needs all declared
  runtime dependencies (the local Python environment currently lacks Redis).
- Fresh Figma comparison remains unavailable because the connected Figma MCP
  quota is exhausted. Existing FE designs and frame mappings were used. Advanced
  editor metadata (including keyframe/easing/HDRI/orbit options) is persisted;
  the existing viewer continues using its supported camera A/B or registered
  camera GLB and procedural-sky behavior. No renderer/control rewrite is included.
- Ingestion uses its existing four durable states; no simulated cancel state is
  introduced. Choose pipelines from Ingestion to index approved revisions.
  AI guide evidence remains managed through actual linked knowledge passages;
  fabricated default questions and source references were removed from Tour UI.
