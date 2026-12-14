import type { StudioExploreAreaConfig, Vector3Tuple } from '@/types/studio';
const axes = ['x', 'y', 'z'] as const;
export function studioBoundsGeometry(area: Pick<StudioExploreAreaConfig, 'min_bounds' | 'max_bounds'>) {
  const center = {} as Vector3Tuple, size = {} as Vector3Tuple;
  axes.forEach(axis => { center[axis] = (area.min_bounds[axis] + area.max_bounds[axis]) / 2; size[axis] = area.max_bounds[axis] - area.min_bounds[axis]; });
  return { center, size };
}
export function setStudioBounds(area: StudioExploreAreaConfig, center: Vector3Tuple, size: Vector3Tuple): StudioExploreAreaConfig {
  if (axes.some(axis => !Number.isFinite(center[axis]) || !Number.isFinite(size[axis]) || size[axis] <= 0
    || Math.abs(center[axis]) + size[axis] / 2 > 1_000_000)) throw Error('Explore area center and dimensions are invalid.');
  const min_bounds = {} as Vector3Tuple, max_bounds = {} as Vector3Tuple;
  axes.forEach(axis => { min_bounds[axis] = center[axis] - size[axis] / 2; max_bounds[axis] = center[axis] + size[axis] / 2; });
  return { ...area, min_bounds, max_bounds };
}
