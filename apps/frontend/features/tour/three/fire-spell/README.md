# Dragon fire volume

Adapted from [iamtechartist/fire-spell](https://github.com/iamtechartist/fire-spell),
commit `96215e1bfeb3395bce5e28baf22dcb990470898b` (MIT, © 2026 Techartist).
The temperature ramp from `src/sim.js` and absorption integration from
`src/volume.js` are translated from TSL to GLSL. See the adjacent LICENSE.

This adapter uses procedural moving density instead of the original WebGPU
fluid solver and its 3D storage textures. It shares the tour's WebGL renderer,
camera, depth buffer and scene. Only Cầu Rồng s6 enables it. A fixed proxy mesh
uses up to 40 ray samples (24 below 700 CSS pixels), with early termination and
two noise octaves on small screens. The mesh is hidden outside fire bursts and
their 1.4-second travel time plus a 0.18-second emission fade. Leaving the scene hides it immediately; hidden tabs
and reduced-motion pause the existing breath clock. Geometry and material are
reused and disposed with the tour. Water remains the existing particle effect.

Fragment depth uses the first visible gas sample for opaque scene occlusion.
It does not integrate scene depth through the volume, so a solid object embedded
inside a plume can still have approximate partial occlusion. No extra scene pass
or fluid simulation is introduced. Ray counts are work limits, not FPS guarantees.

Local browser QA used the actual Cầu Rồng s6 scene with its water and lights.
After a 26-second warmup, a 26-second sample measured frame intervals with
`performance.now()` before the engine's delta clamp. At 1280×720 CSS pixels
(1920×1080 drawing buffer), the desktop browser measured 77.4 FPS during fire,
85.3 during water and 86.7 during idle phases; fire p95 was 16.4 ms. At 390×844
on the same machine, the 24-sample tier measured about 120 FPS in each phase.
The narrow viewport is a responsive test, not a physical phone benchmark.
These observations are not an A/B comparison against the previous particle fire
and do not guarantee performance on another device. Temporary timing probes were
removed after QA. The browser compiled both quality paths without shader errors;
navigation s6 → s5 → s6 was exercised. Existing captions return HTTP 404.
