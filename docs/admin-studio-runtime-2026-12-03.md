# Studio runtime completion and merge verification ? 2026-12-03

## Delivered behavior

- Saved tours and authenticated draft previews expose optional typed `scene.studio`
  camera/environment/explore settings. The existing batch authoring loader is
  reused; older databases without the workspace table retain legacy behavior.
- Camera mode `ab` applies saved duration, easing, endpoint FOV and up vectors.
  Mode `keyframes` samples saved position, target and FOV at absolute playback time.
  Segment easing belongs to the outgoing keyframe. Non-looping motion holds its
  final pose; looping motion wraps at the saved duration. Registered GLB mode
  retains the existing camera-animation implementation and source priority.
- Studio provides camera-only Play/Pause and Seek controls, including scenes
  without narration. Narration pauses while that preview clock owns the camera.
  Same-origin/frame checks and request identifiers guard the preview bridge.
- Orbit settings apply on entering Explore: minimum/maximum distance and polar
  angle. Guided bounds constrain the camera volume; leaving Explore restores the
  previous controls. Walk collision follows the saved flag; legacy scenes retain
  existing behavior.
- Custom Radiance HDRI drives both background and PMREM image-based lighting.
  Saved exposure, ambient intensity and fog near/far are applied. Procedural sky
  remains available, and failed HDRI loads produce an error with sky fallback.
  Replaced, aborted and disposed loads cannot overwrite a newer scene or retain
  unused HDRI GPU resources.
- HDR uploads use existing owned upload tickets and the Heritage media bucket:
  purpose `environment`, MIME `image/vnd.radiance`, maximum 32 MiB, supported
  Radiance orientation `-Y height +X width`, maximum 4096 ? 2048. Server validation
  checks the header before finalization; the viewer performs full RGBE decoding.
  Configure public media GET/PUT CORS as in the existing rollout guide.

The runtime extension needs no new database migration beyond the existing
`admin_scene_workspace` and asset-upload tables. The merged develop branch also
contains its own water/authoring changes and migration; follow the operator's
normal deployment procedure, rather than automatically applying migrations here.

## Merge decisions

Studio/water integration used develop `8bbd26f`. A subsequent chat-only update
`ea35762` was also merged without conflicts before delivery. Conflicts in the public serializer,
Studio schema, tour player and engine were resolved by retaining both:

- water rendering, water payloads, scene ordering/readiness and Dev Studio draft import;
- advanced camera/HDRI/orbit playback and preview controls.

Camera FOV/up values imported by Dev Studio remain validated, serialized and
applied. Publication readiness accepts valid persisted keyframes even when the
legacy scene A/B columns are empty. The tour payload uses one authoring batch
query instead of separately loading duplicate workspace settings.

## Verification

- 95 frontend tests passed across tour/camera/HDRI, water, Dev Studio drafts,
  manager helpers and scene ordering. This includes deterministic backwards seek,
  FOV/up interpolation, orbit limit restoration, actual HDR pixel decoding,
  stale-load rejection and disposal.
- 49 backend tests passed across Studio/assets, authoring import, scene metadata,
  heritage and camera configuration. After the keyframe publication-readiness
  fix, the focused Studio/authoring run passed all 28 tests.
- TypeScript passed; targeted ESLint passed without warnings/errors.
- Chrome WebGL with disposable GLB/Radiance assets and an isolated SQLite API:
  saved keyframe seek to 2 seconds produced position `(1.5, 1.5, 4.5)` and FOV 55;
  play advanced the camera, pause held it, GLB/HDRI requests returned 200, and
  there were no uncaught JavaScript errors. The flow was repeated after merge.
- Two pre-existing tour test fixtures were verified against the baseline before
  correction: a ray intended to miss the badge was inside its scaled disc, and
  synthetic pointer events omitted mouse buttons/window delivery. Corrected
  fixtures retain the original behavioral assertions and now exercise real
  browser-equivalent inputs.

No deployed database, real account, R2 object or server process was changed by
these tests. This verifies code and isolated runtime behavior; the operator must
still deploy the merged frontend/backend to dev for acceptance against real data.

## Implementation references

The implementation uses the installed Three.js loaders and resource lifecycle,
consistent with the official [HDRLoader](https://threejs.org/docs/pages/HDRLoader.html)
and [PMREMGenerator](https://threejs.org/docs/pages/PMREMGenerator.html) documentation.
