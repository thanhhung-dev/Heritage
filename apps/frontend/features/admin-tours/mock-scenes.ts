export type Material = { id: string; name: string; type: 'image' | 'video'; url: string; serverMediaId?: number; file?: File };
export type Scene = { id: string; title: string; slug: string; description: string; duration: number; model: 'exterior' | 'interior'; ambient: 'main' | 'alternate'; pinned: boolean; questions: string[]; materials: Material[] };
export const MOCK_TOURS = [{ id: 'hue', title: 'Hue Imperial City' }, { id: 'hoi-an', title: 'Hoi An Ancient Town' }, { id: 'new-tour', title: 'New heritage tour' }];
export const INITIAL_SCENES: Scene[] = ['Heritage overview', 'Ngo Mon Gate', 'Western Archway', 'Five Phoenix Pavilion', 'Architectural Highlights'].map((title, index) => ({
  id: `scene-${index}`, title, slug: ['overview', 'ngo-mon', 'cong-vom-phia-tay', 'lau-ngu-phung', 'dau-an-kien-truc'][index],
  description: index === 1 ? 'Begin the journey at Ngo Mon Gate and explore the architecture and stories of the Hue imperial court.' : '',
  duration: [45, 90, 75, 120, 75][index], model: 'exterior', ambient: 'main', pinned: index === 0,
  questions: index === 1 ? ['Why does Ngo Mon Gate have five entrances?', 'What makes the Five Phoenix Pavilion roof distinctive?'] : [], materials: [],
}));
export function createMockScenes(tourId: string): Scene[] {
  if (tourId === 'new-tour') return [];
  return INITIAL_SCENES.map((scene, index) => ({ ...scene, questions: [...scene.questions], materials: [],
    ...(tourId === 'hoi-an' ? { title: ['Town overview', 'Japanese Covered Bridge', 'Old Town Streets', 'Merchant Houses', 'Riverside'][index], slug: ['overview', 'covered-bridge', 'old-town', 'merchant-houses', 'riverside'][index], description: '', questions: [] } : {}),
  }));
}
export function validateScene(values: Pick<Scene, 'title' | 'slug' | 'duration'>, scenes: Scene[], editingId?: string) {
  if (!values.title.trim() || values.title.length > 120) return 'Enter a scene name of up to 120 characters.';
  if (values.slug.length > 120 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(values.slug)) return 'Use lowercase letters, numbers and single hyphens for the slug.';
  if (scenes.some(scene => scene.slug === values.slug && scene.id !== editingId)) return 'This slug is already used in this tour.';
  if (!Number.isInteger(values.duration) || values.duration < 1 || values.duration > 3600) return 'Enter a duration from 1 to 3600 seconds.';
  return null;
}
export function reorderScenes(scenes: Scene[], id: string, targetId: string): Scene[] {
  const from = scenes.findIndex(scene => scene.id === id);
  const to = scenes.findIndex(scene => scene.id === targetId);
  if (from < 0 || to < 0 || from === to || scenes[from].pinned || scenes[to].pinned) return scenes;
  const next = [...scenes];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}
export function formatDuration(seconds: number) { return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`; }
