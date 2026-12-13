# Metaverse exhibit information

Open `/content/am-thuc-hue`. Click or tap the surface of an exhibit to open its
fullscreen inspection dialog, matching the Galerio reference: a large isolated
model on a dark field with static light specks on the left, and a title, divider
and the shared tour `HighlightPanel` on the right. The `artifact` variant changes
only its layout and labels, reusing description expansion, collapse, close,
media/audio playback and error handling. On mobile, the model sits above a
scrollable information section. Drag to rotate, scroll or pinch to zoom, or use
the zoom and reset buttons. When the canvas is focused, arrow keys rotate,
plus/minus zoom, and Home resets the view. “Tự động xoay” explicitly toggles
continuous rotation; it defaults to off. The isolated preview gently floats up
and down over a 4.8-second cycle. Floating stops for `prefers-reduced-motion`;
hiding the tab pauses the animation clock so it resumes without a jump.
Close with the close button or Escape. The native modal keeps focus inside and
restores it when closed. Walking input pauses while the dialog is open and resumes
without resetting the camera.

The preview clones the exhibit identified by `mesh_name` from the loaded world,
including its child parts, and centers it for inspection. Geometry, materials and
textures stay shared with the tour loader; the museum is not downloaded again.
With reduced motion enabled and rotation off, rendering happens only on interaction
or resize. A single animation loop otherwise drives floating and rotation. It releases its controls,
observer, pending frame and WebGL context when closed. Missing or empty exhibit
groups show an unavailable message while retaining the information section.

## Exhibit mapping

The existing REST payload supplies `heritage.metaverse_config.highlights`.
Each exhibit uses `mesh_name` to name its GLB mesh or ancestor group, plus
`popup_title`, `popup_text` and optional media/audio fields. No new API or database
schema is required. `lens_pos` can stay null when selecting the exhibit itself.

GLTFLoader changes spaces and reserved characters in `Object3D.name`; it retains
the original Blender node name in `userData.name`. Matching checks both names on
the clicked mesh and its ancestors. The nearest visible model surface blocks
selection of exhibits behind it. A drag, cancelled gesture or secondary mouse
button does not open the panel.

## Food exhibit descriptions

`food-artifacts.ts` supplies short, sourced descriptions for nine individually
verified exhibits from the [museum's Galerio room](https://galerio.io/vi/space/684078d3d9df9431422ce388),
read on 2026-12-12. Their group names were checked against the public tour's
`AmThuc-Hue.glb` metadata. These descriptions apply only to `am-thuc-hue`, and only
when API text is empty or is the exact existing placeholder. Authored API text
always takes priority. A source link appears for the supplied descriptions.

The API contains ten exhibits. Exhibit 07, **Bộ khay dĩa hình cánh hoa**, keeps its
API text because its individual historical label has not been verified. No mesh
name or historical description is inferred. Image, video and audio controls appear
only when their corresponding URLs are provided by the API.

Run the focused regressions from `apps/frontend`:

```sh
node --import tsx --test tests/artifact-motion.test.ts tests/artifact-preview.test.ts tests/metaverse-interactions.test.ts tests/pointer-selection.test.ts tests/metaverse-walk-pause.test.ts tests/metaverse-spawn.test.ts tests/walk-controls.test.ts
```
