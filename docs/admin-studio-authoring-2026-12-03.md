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
