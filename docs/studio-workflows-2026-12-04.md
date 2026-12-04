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
