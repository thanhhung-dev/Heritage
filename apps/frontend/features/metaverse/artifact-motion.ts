/** Preview radius is normalized to 1; the full vertical travel is just 5.5% of its diameter. */
export function createArtifactFloat() {
  const period = 4.8;
  const amplitude = 0.055;
  let elapsed = 0;
  return {
    step(delta: number, reducedMotion = false) {
      if (reducedMotion) return 0;
      elapsed = (elapsed + Math.max(0, delta)) % period;
      return Math.sin(elapsed / period * Math.PI * 2) * amplitude;
    },
  };
}
