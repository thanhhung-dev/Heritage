# Admin 3D Studio authoring

## Scope and evidence

Only the Admin Studio workflow and its REST services are in scope. The public tour engine is reused; navigation, Members, Library and Tour Manager layouts remain unchanged. No production migration or content rewrite is part of this work.

Read-only inspection on 2026-12-03 confirmed the configured `https://dev-api.worldheritagea.tech/api` exposes Studio, scene and preview endpoints. Its public heritage API returned 17 records. Lăng Tự Đức has overview and narrative scenes; Cầu Rồng has overview scene 509 and a GLB in `storage/da-nang/cau-rong/models/`. The configured `heritage` R2 bucket lists eight GLB objects, including separate An Định exterior/interior models. These observations came from the deployed API and actual R2 listing, not local seed data. The local `.env` PostgreSQL target is a separate localhost database and is not silently substituted for dev-api.

Figma file `hyZGcP7zvicYLg3O7X2E2F` is identified. The existing contract document maps Studio to frames `1705:9151`–`1705:11517`. The Figma MCP Starter-plan limit blocked detailed design context/screenshots during this task. Preserve the existing Studio layout and styles; a fresh pixel comparison cannot be claimed.

## Existing data model

| Table | Relevant attributes | Studio meaning |
| --- | --- | --- |
| `heritage` | `id`, `slug`, `title`, exterior/interior model URLs, languages, publication state | Tour identity and shared model references; one model can serve many narrative scenes |
| `scene` | `id`, `heritage_id`, `sequence`, `title`, `description`, start/end camera positions/targets, camera path URL, `use_interior_model`, `use_ambient_audio_alt`, `sky_preset_id` | Ordered story segments, overview at sequence -1; textual narrative and legacy viewer camera columns |
| `admin_scene_workspace` | `scene_id`, `version`, JSONB `settings` | Advanced camera/keyframes, environment, exploration, water and hotspot display settings; optimistic concurrency |
| `model_asset` | `id`, `scene_id`, `file_url`, `format`, `lod_level`, `compression`, `file_size_bytes` | Scene-specific model or camera-path reference; bytes remain in R2 |
| `sky_preset` | light, atmosphere and exposure properties | Saved scene lighting; avoid modifying shared presets |
| `interactive`, `interactive_highlight` | scene ownership, mode, camera/pin positions, popup content and sort order | Existing exploration/hotspots, preserved during story editing |
| `voice`, `heritage_voice`, `voice_clip` | narrator ownership, scene, audio/caption URLs, bubble text and sort order | Real narration sources; no synthetic clips or sample transcript fallback |
| `admin_audit_event` | actor, action, resource and metadata | Traceable Studio mutations in the same transaction |

## Implementation sequence

Thirty focused commits cover: schema/source audit; atomic narrative metadata; keyframe validation; storyboard reads; shot creation and reuse of model references; verified R2 model attachment; typed Studio contracts; narrative inspector; story navigation/order; camera capture/keyframe tools; deterministic timeline preview; HDRI/explore preview; R2 asset selection; undo/redo and keyboard actions; conflict/permission/error handling; persistence and browser regressions; operational documentation and final verification.

All production reads use authenticated APIs or server-side R2 access. Tests use isolated database fixtures for mutations. Existing R2 models may be inspected read-only for preview verification; production scenes and model objects are not rewritten for tests.

## Authoring workflow

1. Open `/admin/studio/<real scene id>` from the existing Admin tour. Studio reads that scene, its heritage, model references, saved camera settings and audio from the configured Admin API.
2. Edit **Câu chuyện** for the scene title, narrative and interior/exterior preference. Changes remain in the draft until **Lưu phân cảnh**.
3. Use A → B for two poses, or **Camera Path → Nhiều góc quay** for keyframes. **Vừa khung model** returns to the model's fitted view when an old camera points away from its geometry. Move the real camera, capture a shot, edit its time/FOV/easing and preview using timeline markers. Editing a selected keyframe keeps that shot in view. Preview uses the same sampler as the tour runtime; looping is controlled by the transport so manual seeking can inspect the last frame. A GLB camera path remains a separate mode and requires an animated camera.
4. Change lighting/HDRI, water or exploration in the existing inspector. **Thử khám phá** applies draft orbit/walk settings. An HDRI upload creates a verified asset, but does not publish the scene until its configuration is saved.
5. **Chọn model từ R2** browses the configured Heritage bucket. Applying a model checks its real object size, ETag and GLB 2 header on the backend before changing its scene association. No object is copied or deleted. **Dùng model chung của tour** removes the scene override only; a shared model must exist and camera-path associations are preserved.
6. Save the current scene, then **Thêm phân cảnh cùng model** to continue the story. Camera/environment settings and model URLs are reused, while narration and hotspots start separately. The creation consumes the source signature to prevent replayed requests from creating extra scenes. Move scenes up/down in the story panel; overview stays pinned and stale orders return 409.
7. Save/reload to verify the server version. The editor retains drafts on failed saves or conflicts. Undo/redo is bounded to 50 in-memory changes; it does not undo already-saved database changes. Ctrl/⌘ S saves, Ctrl/⌘ Z and Shift Z undo/redo outside text inputs, and K captures the selected camera pose.

## REST additions

All paths are under `/api/admin/scenes/{scene_id}` and require the existing current-database Admin guard. Responses use `Cache-Control: private, no-store`.

| Method/path | Request | Effect |
| --- | --- | --- |
| `PUT /studio` | Existing full write plus optional `narrative: {title, description, use_interior_model, use_ambient_audio_alt}` | Narrative, camera, lighting, exploration, hotspots and optional audio share the existing transaction/signature |
| `GET /studio/storyboard` | None | Actual heritage scene order, titles, camera durations, modes, keyframe counts and model sources |
| `POST /studio/shots` | `expected_signature`, user-authored title/description and source flags | Append a normal scene using the saved camera/model references; no R2 copy |
| `GET /studio/assets` | `prefix`, optional opaque `cursor` | Immediate R2 folders and GLB files; pagination preserved |
| `POST /studio/model-reference` | `expected_signature`, `object_key`, `purpose: world | camera_path` | Validate the actual R2 object and update a scene reference |
| `POST /studio/inherit-model` | `expected_signature` | Return to an existing shared model without deleting R2 files |

Story ordering reuses `PATCH /api/admin/heritages/{heritage_id}/scenes/order` with the complete normal-scene IDs and expected current order. Existing callers that omit `narrative` retain their scene metadata. No database migration or new dependency was introduced.

## Server rollout

Deploy the matching frontend **and backend** commit; the currently inspected live OpenAPI already has the earlier Studio endpoints, but the additions above are new code. A frontend refresh alone cannot install backend routes.

- Keep the Admin API pointed to the intended dev database. Do not use localhost seed accounts as a fallback.
- The pre-existing `admin_scene_workspace` and `admin_audit_event` tables must be installed through the normal approved migration process. This task does not apply migrations to the live database.
- Configure server-only `R2_ENDPOINT_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, **`R2_HERITAGE_BUCKET=heritage`** and the matching **`R2_HERITAGE_PUBLIC_BASE_URL`**. Model selection never falls back to the knowledge bucket. The actual model/CDN host must be permitted by the existing asset URL policy.
- R2 selection needs ListBucket/GetObject permissions. Existing asset uploads also need the existing upload configuration and write permissions. Private credentials never enter the browser.
- Direct browser loading of a public model needs the bucket/CDN's existing CORS configuration and reachable asset URLs. Selection verifies bounded bytes on the server; the viewer reports decoding, camera-animation or network failures instead of inserting sample geometry.
- Saved edits on published heritages follow the existing immediate-visibility behavior, explicitly shown in Studio. This work does not add a separate publishing/draft storage system.

## Verification and boundaries

The focused backend suite covers real HTTP authorization with isolated SQLite, optimistic signatures, narrative persistence and rollback, model-reference inheritance, immutable R2 reads, story creation/replay and ordering. Frontend tests cover camera parity, keyframe identities/timing, overview protection, history and API payload preservation. The Chrome regression exercises actual WebGL, capture, timeline, narrative/keyframe reload, undo/redo, keyboard save, model selection, scene creation/order, conflicts and mobile width.

`apps/frontend/tests/admin-studio.browser.mjs` can use an already-installed Playwright runtime and Chrome. `--model-url <public R2 GLB URL>` reads a real model while keeping every mutation on the isolated fixture API. `--output <directory>` retains screenshots. The ordinary run uses synthetic geometry to make UI regression deterministic; it is not a production fallback. Backend mutation tests do not prove deployed-schema migrations or live database write permissions.

The Figma limit described above remains a verification limit: the existing layout was reused, but a fresh visual comparison against the connected file was unavailable.

The real-model browser run loads the 71,159,020-byte Cầu Rồng GLB from R2 read-only. Its isolated test browser adapts CORS for its ephemeral origin; a direct header check confirmed the actual bucket already allows `http://localhost:3000`. This test does not change bucket CORS settings or certify every deployment origin. Frontend unit coverage totals 30 targeted tests and backend coverage totals 58 targeted tests at final integration, in addition to TypeScript, lint and browser checks. Every mutation in those browser runs goes to the fixture API; live dev database write permissions and server deployment remain operational checks.

The new backend model verifier was also exercised directly against that real object: HEAD/ETag and its 12-byte GLB header matched, with zero writes. The final browser run additionally checks that long keyframe inspectors scroll independently without stretching the viewport, that framing a model gives a capturable pose, and that Ctrl/⌘ S commits an in-progress numeric field before saving.
