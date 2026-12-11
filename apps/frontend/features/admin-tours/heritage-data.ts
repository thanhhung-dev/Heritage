import { createMockScenes, type Scene } from './mock-scenes';

export type AssetKey = 'card' | 'splash' | 'hover' | 'logo' | 'ambient' | 'alternate' | 'transition' | 'exterior' | 'interior';
export type Asset = { name: string; size: number; status: 'ready' | 'uploading' | 'error'; url?: string; error?: string; progress?: number };
export type Heritage = {
  id: string; title: string; slug: string; tagline: string; headline: string; description: string;
  region: string; lat: number | null; lng: number | null; zoom: number; languages: string[];
  status: 'Draft' | 'Pending Review' | 'Published'; launchDate: string; updated: string; sceneCount?: number;
  assets: Partial<Record<AssetKey, Asset>>; scenes: Scene[];
};
export const ASSET_SLOTS: { key: AssetKey; label: string; technical: string; kind: 'image' | 'video' | 'audio' | 'model'; extensions: string[]; maxMB: number; required?: boolean }[] = [
  { key: 'card', label: 'Card image', technical: 'CardImage', kind: 'image', extensions: ['jpg', 'jpeg', 'png', 'webp'], maxMB: 10, required: true },
  { key: 'splash', label: 'Splash image', technical: 'SplashImage', kind: 'image', extensions: ['jpg', 'jpeg', 'png', 'webp'], maxMB: 10, required: true },
  { key: 'hover', label: 'Hover video', technical: 'HoverVideo', kind: 'video', extensions: ['mp4', 'webm'], maxMB: 50 },
  { key: 'logo', label: 'Partner logo', technical: 'PresentedbyLogo', kind: 'image', extensions: ['svg', 'png'], maxMB: 2 },
  { key: 'ambient', label: 'Ambient audio', technical: 'AmbientAudio', kind: 'audio', extensions: ['mp3', 'wav', 'ogg'], maxMB: 20 },
  { key: 'alternate', label: 'Alternate ambient audio', technical: 'AltAmbientAudio', kind: 'audio', extensions: ['mp3', 'wav', 'ogg'], maxMB: 20 },
  { key: 'transition', label: 'Transition sound effect', technical: 'TransitionSFX', kind: 'audio', extensions: ['mp3', 'wav', 'ogg'], maxMB: 5 },
  { key: 'exterior', label: 'Exterior model', technical: 'ExteriorGLB', kind: 'model', extensions: ['glb'], maxMB: 100, required: true },
  { key: 'interior', label: 'Interior model', technical: 'InteriorGLB', kind: 'model', extensions: ['glb'], maxMB: 100, required: true },
];

export function slugify(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120);
}
export function blankHeritage(): Heritage {
  return { id: '', title: '', slug: '', tagline: '', headline: '', description: '', region: '', lat: null, lng: null, zoom: 16, languages: ['Vietnamese'], status: 'Draft', launchDate: '', updated: '', assets: {}, scenes: [] };
}
export function modelsReady(record: Heritage): boolean {
  return record.assets.exterior?.status === 'ready' && record.assets.interior?.status === 'ready';
}
export function createHeritageFixtures(): Heritage[] {
  const titles = ['Hue Imperial City', 'Hoi An Ancient Town', 'My Son Sanctuary', 'Temple of Literature', 'Ho Citadel', 'Independence Palace'];
  return titles.map((title, index) => {
    const scenes = createMockScenes(index === 1 ? 'hoi-an' : 'hue');
    while (scenes.length < 6) scenes.push({ ...scenes[4], id: 'scene-5', title: 'Heritage stories', slug: 'heritage-stories', questions: [], materials: [] });
    const assets: Heritage['assets'] = {};
    for (const key of ['card', 'splash', 'ambient', 'exterior', 'interior'] as AssetKey[]) {
      assets[key] = { name: slugify(title) + '-' + key + (key === 'exterior' || key === 'interior' ? '.glb' : key === 'ambient' ? '.mp3' : '.webp'), size: key === 'exterior' || key === 'interior' ? 86400000 : 1800000, status: 'ready' };
    }
    if (index === 0) {
      delete assets.interior;
      assets.hover = { name: 'hue-hover.mp4', size: 34000000, status: 'uploading', progress: 68 };
      assets.alternate = { name: 'ambient-backup.exe', size: 1200000, status: 'error', error: 'Unsupported file type. Choose MP3, WAV or OGG.' };
      assets.transition = { name: 'transition-soft.wav', size: 420000, status: 'ready' };
    }
    if (index === 2) assets.exterior = { ...assets.exterior!, status: 'error', error: 'The sample model needs review.' };
    if (index === 4) delete assets.exterior;
    return { ...blankHeritage(), id: ['hue', 'hoi-an', 'my-son', 'literature', 'ho-citadel', 'independence'][index], title, slug: slugify(title), tagline: 'One journey, many layers of memory.', headline: 'Explore cultural heritage through an immersive experience', description: 'Discover the architecture, stories and cultural context of this heritage site.', region: index < 3 ? 'Central' : index < 5 ? 'Northern' : 'Southern', lat: index === 0 ? 16.4698 : 15.88, lng: index === 0 ? 107.5793 : 108.33, languages: ['Vietnamese', 'English'], status: index < 2 ? 'Published' : index === 2 ? 'Pending Review' : 'Draft', launchDate: index === 0 ? '' : '2026-12-01', updated: '2026-11-' + (26 - index), assets, scenes: scenes.slice(0, [5, 6, 4, 4, 3, 3][index]) };
  });
}
export function publishIssues(record: Heritage): string[] {
  const issues: string[] = [];
  if (!record.title.trim()) issues.push('Title is required.');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(record.slug)) issues.push('A valid slug is required.');
  if (!record.headline.trim()) issues.push('Headline is required.');
  if (!record.description.trim()) issues.push('Description is required.');
  if (!record.region) issues.push('Region is required.');
  if (record.lat === null || !Number.isFinite(record.lat) || record.lat < -90 || record.lat > 90 || record.lng === null || !Number.isFinite(record.lng) || record.lng < -180 || record.lng > 180) issues.push('Valid coordinates are required.');
  if (!record.languages.length) issues.push('Choose at least one language.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.launchDate) || !Number.isFinite(Date.parse(record.launchDate)) || new Date(record.launchDate).toISOString().slice(0, 10) !== record.launchDate) issues.push('A valid launch date is required.');
  for (const slot of ASSET_SLOTS) if (slot.required && record.assets[slot.key]?.status !== 'ready') issues.push(slot.label + ' is required and must be ready.');
  if (Object.values(record.assets).some(asset => asset?.status === 'error' || asset?.status === 'uploading')) issues.push('Resolve asset errors and finish uploads before publishing.');
  return issues;
}
export function validateAsset(file: Pick<File, 'name' | 'size' | 'type'>, key: AssetKey) {
  const slot = ASSET_SLOTS.find(item => item.key === key)!;
  const extension = file.name.split('.').pop()?.toLowerCase() || '';
  if (!slot.extensions.includes(extension)) return 'Unsupported file type. Choose ' + slot.extensions.join(', ').toUpperCase() + '.';
  if (file.size === 0) return 'The selected file is empty.';
  if (file.size > slot.maxMB * 1024 * 1024) return 'File exceeds the ' + slot.maxMB + ' MB limit.';
  if (slot.kind !== 'model' && file.type && !file.type.startsWith(slot.kind + '/')) return 'File content type does not match this asset slot.';
  return null;
}
