import type { StudioStoryboard } from '@/types/studio';

/** Overview remains pinned at -1; send the complete normal-scene order for conflict checks. */
export function moveStudioStoryScene(board: StudioStoryboard, id: number, direction: -1 | 1) {
  const expected_scene_ids = board.scenes.filter(scene => scene.sequence >= 0).map(scene => scene.id);
  const scene_ids = [...expected_scene_ids], index = scene_ids.indexOf(id), target = index + direction;
  if (index < 0 || target < 0 || target >= scene_ids.length) return null;
  [scene_ids[index], scene_ids[target]] = [scene_ids[target], scene_ids[index]];
  return { expected_scene_ids, scene_ids };
}
