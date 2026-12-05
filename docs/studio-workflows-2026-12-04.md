# Studio workflow completion

Scope: Admin 3D Studio only. Keep the existing tour viewer, Library, Members and tour management screens intact. The six supplied designs cover camera A/B, imported camera paths, environment, exploration, initial model setup and progressive loading.

## Database ownership

| Table | Attributes used | Responsibility |
| --- | --- | --- |
| heritage | id, title, slug, exterior_model_url, interior_model_url | Tour identity and inherited worlds; Studio must not accidentally rewrite another scene's shared source |
| scene | heritage_id, sequence, title, description, cam_start_pos/target, cam_zoom_pos/target, camera_path_url, instant_move, use_interior_model | One story segment and its legacy playback columns |
| model_asset | scene_id, file_url, format, lod_level, compression, file_size_bytes | Scene world/path associations; R2 bytes are separate from database references |
| admin_scene_workspace | scene_id, version, settings JSONB | Advanced camera, environment, exploration and optimistic concurrency |
| sky_preset | elevation, azimuth, exposure, turbidity, rayleigh, cloud_coverage/density, light_settings | Clone-on-write scene lighting, preserving shared presets |
| interactive / interactive_highlight | scene_id, mode, explore_area, camera/pin positions, popup fields | Existing walk area and scene-owned hotspots |
| admin_asset_upload | actor_account_id, purpose, public_url, size_bytes, completed_at | Verified, actor-owned upload receipts; incomplete uploads cannot become models |
| admin_audit_event | actor, action, resource, metadata | Atomic mutation history |
| voice_clip / voice / heritage_voice | scene/voice ownership and audio/caption URLs | Existing narration, preserved during camera and model edits |

## Planned changes

Twenty focused commits will add bounded GLB inspection, camera-path eligibility checks, signed model attachment, scene readiness, typed clients, clear model setup/upload roles, path duration/error controls, persisted atmosphere parameters, exploration bounds tools, viewport diagnostics, initial setup, and targeted API/browser verification. Existing JSONB columns are sufficient; no schema migration is planned.

Implementation uses authenticated API data and server-side R2 access. Browser tests mutate isolated fixture state; backend integration tests use an isolated database. Live API/R2 checks are read-only. A successful test is not evidence that the new backend has been deployed.

Figma frame `1705:9151` was read through design context and its screenshot on 2026-12-04. The rendered building, camera annotations and asset names in the design are examples: the implementation must derive geometry and metadata from the selected real tour rather than embed the sample building as an image.

## Finished workflows

Follow-up: opening Studio now defaults to the story inspector beside the interactive 3D model. A/B capture or keyframe capture is available in that same inspector. The model URL and saved sky come from the authenticated Studio response, so the editor no longer depends on a second `/preview` call. Sibling-scene navigation loads separately and its failure leaves the current scene editable. The initial view frames the model's geometry; previously saved camera poses are applied only when explicitly selected or previewed. This was browser-tested with the actual Cầu Rồng GLB while both the preview endpoint and sibling-scene endpoint were deliberately unavailable in the isolated API fixture.

- The scene sidebar separates inherited exterior/interior worlds, a scene-specific model and a GLB camera path. Selecting or uploading an asset explicitly assigns its role to this scene. It does not alter shared Heritage model URLs or delete R2 objects.
- R2 selection inspects the actual GLB metadata before enabling Apply. A world needs mesh geometry. A path needs an animation moving a camera or its parent. The backend repeats the checks and compares ETags, so a UI bypass or changed object cannot silently register a different asset. Existing legacy paths remain readable; changing the path through Studio requires the verified selector.
- Uploads use the existing signed HTTPS transport and backend completion receipt. The new attachment endpoint requires an actor-owned, completed model receipt in the configured Heritage bucket plus a fresh Studio signature. If upload completes but attachment fails, **Thử gán lại file đã tải** retries attachment without uploading the bytes again. **Chọn file khác** dismisses the pending association while retaining the existing R2 object.
- First-model setup has an actionable empty state. The sidebar's saved-state check reports missing models or camera configuration and links to the relevant editor. It is not a claim that an unsaved draft or an undeployed backend is ready.
- A/B and keyframes reuse the existing playback sampler. The viewport can display actual camera frusta/path lines and a model-sized grid. Helpers are opt-in editor objects and are disposed on update/unmount; ordinary public playback does not mount them. The GLB path timeline reads the engine's actual clip duration; longer narration holds the last camera frame. Instant scene entry remains the existing `scene.instant_move` setting.
- Atmosphere controls persist turbidity, Rayleigh scattering, cloud coverage/density, fog range/color and existing lighting/HDRI fields. Null atmosphere values inherit the saved sky. Scene lighting is cloned on write, keeping shared presets intact. No change to the public environment renderer was required.
- Exploration offers center/full dimensions, rotation around Y, model-bound fitting, spawn capture, navigation limits and introductory text. Rotation is also written to the existing interactive area's quaternion for viewer compatibility. The introduction uses `interactive.explore_title` and `interactive.explore_description` and is retained in workspace settings.
- Leaving path mode removes its former scene model association in the save transaction so the camera GLB cannot later be mistaken for world geometry. It never deletes the file from R2. Changing shared tour model references invalidates the Studio signature to prevent a stale editor overwriting newer work.

## Additional REST contracts

All endpoints require the current database administrator guard and return `Cache-Control: private, no-store`.

| Method / path under `/api/admin/scenes/{scene_id}` | Result / write contract |
| --- | --- |
| GET `/studio/assets/inspect?key=...` | Real GLB size, mesh/camera counts, animation names/durations and camera-path eligibility |
| GET `/studio/preflight` | Current signature, effective world source/URL and structured configuration issues for the saved scene |
| POST `/studio/model-upload` | `{expected_signature, upload_id, purpose: "world" or "camera_path"}`; verifies the upload receipt and returns the refreshed Studio state |

The existing `/studio/model-reference` endpoint now verifies role metadata as well as the GLB header. Metadata reads use exact byte ranges and one ETag, with a maximum 4 MiB JSON chunk. Geometry is not downloaded by this inspection. An oversized/invalid metadata document returns 422; stale signatures or object changes return 409. There is no background transcoding or invented LOD/texture progress.

## Real-source verification, 2026-12-04

- Public dev API returned HTTP 200 and **17 heritage records**. Its OpenAPI did **not** yet contain the new inspect endpoint. Reading ORM definitions and deployed API payloads is not direct SQL access to the server database; that was not used for this verification.
- Server-side R2 inspection of `heritage/storage/da-nang/cau-rong/models/CauRong_duoi_gach.glb` found **71,159,020 bytes, 48 meshes, no camera nodes or animations**. This file is eligible as a world and should be authored with A/B or keyframes, not selected as an imported camera path. This check performed zero R2 writes.
- Actual Cầu Rồng GLB bytes were rendered in headless Chrome using the real Studio/Three.js implementation. API mutations and upload tests were directed to an isolated fixture server, not the live database. Test-only routing adapts CORS for the fixture's ephemeral origin; it does not change bucket CORS or production asset loading.

## Verification and rollout

Targeted backend suite: **75 passing tests** across Studio, GLB metadata/assets, tour authoring and scene endpoints. Targeted frontend suite: **33 passing tests** covering camera parity, persistence contracts, bounds geometry, guide disposal, history and validation. TypeScript and lint were checked for the modified Studio modules. Browser checks cover real WebGL, model selection, rejection of invalid camera paths, upload attachment retry without duplicate upload or JWT leakage, narrative/keyframe/atmosphere/explore reload, conflict retention, navigation guards and mobile layout.

Deploy matching frontend and backend from this branch/develop. No new migrations or dependencies are introduced. Existing Admin workspace, asset upload and audit tables must already be installed. Configure backend `R2_ENDPOINT_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_HERITAGE_BUCKET=heritage`, and `R2_HERITAGE_PUBLIC_BASE_URL`, plus the existing allowed asset host policy. The read-only audit supplied the already-known public Cầu Rồng host explicitly because the local environment did not have `R2_HERITAGE_PUBLIC_BASE_URL`; it did not modify configuration files. Never expose storage credentials through `NEXT_PUBLIC_*`.

Allow the actual Admin origin in the bucket's signed upload/public model CORS policy. Verify the new authenticated endpoints return JSON before testing the deployed UI. Use a dedicated QA scene for a real upload/save/reload smoke test after deployment; no production content was rewritten by the automated tests in this task.
