# Water Free preview

Open `/water-preview` or the Water Free link in a development scene editor. This is a standalone technical preview, not the Cầu Rồng model or a replacement for the current tour renderer. No database/API configuration is read or written. There is no promise of equivalence to the commercial Water Pro renderer.

Cầu Rồng's normal tour now reuses the CPU FFT through `features/tour/three/fft-water.ts`, a WebGL adapter for the existing renderer. The standalone preview still uses the upstream WebGPU/TSL shader. See the tour README for placement, capability differences and the temporary frontend-only default. Loading an unrelated tour does not load the FFT adapter.

`WaterPreview.tsx` dynamically loads the renderer only after this route mounts. `preview-engine.ts` owns a separate WebGPURenderer (with Three.js's WebGL2 fallback), the unmodified Water Free FFT/water/sky modules, and the shoreline floor. The existing `three` dependency is sufficient; no package installation or version upgrade is needed. Vendor license, source hashes, and provenance are under `vendor/threejs-water-free`.

## Performance budget

Lighting can be Day, Sunset or Night, independently of the River/Storm sea state. Night uses a dark blue sky, subdued ambient light and cool moonlight shared by the water and sky; it adds no render pass. Storm selects the upstream storm spectrum and swell, initially at 1× strength and 85% foam. The wave multiplier ranges from 0 to 3× for either sea state. Stronger waves change amplitudes, not FFT sizes or render/simulation budgets. This is a wave preview; no rain, lightning or wind particles are added.

| Profile | FFT per cascade | Surface subdivisions | Render ceiling | FFT ceiling | DPR ceiling | Pixel ceiling |
| --- | --- | --- | --- | --- | --- | --- |
| Economy | 32×32 | 80 | 30 Hz | 15 Hz | 1.0 | 0.9 million |
| Balanced | 64×64 | 128 | 45 Hz | 24 Hz | 1.25 | 1.4 million |
| High | 128×128 | 192 | 60 Hz | 30 Hz | 1.5 | 2 million |

These are work ceilings, not guaranteed achieved FPS. There are two FFT cascades. Automatic mode starts at Balanced, reduces render scale after three consecutive slow measurement windows, then falls back to Economy if sustained slowness continues. It never escalates to High automatically. The camera and renderer can update more often than the FFT; moving the camera does not trigger extra FFT work.

Economy compiles out refraction, cloud, micro-detail and sparkle shader paths. Balanced removes cloud and detailed foam paths. Floor caustics are enabled only on High; the other profiles use a simple floor material so setting a zero uniform does not leave expensive caustics in the fragment shader. All profiles retain the upstream spectral-wave simulation. Wave/foam sliders rebuild after 180 ms without further changes; pause does not rebuild the water.

When the document is hidden, requestAnimationFrame is canceled. Pause/reduced motion stop simulation and render only when the view changes. Visibility restoration resets the timing budget without simulating the hidden interval. Unmount removes listeners, disconnects ResizeObserver and releases the water's textures/materials/geometry, floor, controls, renderer and canvas. Settings are confined to this preview.

## Validation

Run `node --test tests/water-preview-vendor.test.mjs` and `./node_modules/.bin/tsx --test tests/water-preview.test.ts`. The tests cover upstream integrity, compatibility of construction with the installed Three.js version, finite FFT samples, disposal, separate render/simulation ceilings, hidden/resume behavior, paused/reduced-motion scheduling, pixel budgets and immutable river tuning. They do not create a GPU context or prove a frame rate.

Browser QA is still required: verify day/sunset/night, river/storm at 0–3× strength, sliders, all quality levels, pause/resume, hidden-tab behavior, mobile layout, and the reported FPS on representative hardware. A successful HTTP response or CPU simulation test is not a visual/GPU benchmark. The upstream shader reflects its procedural sky; this preview does not add planar reflections of a Cầu Rồng model.
