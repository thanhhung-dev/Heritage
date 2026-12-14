import type { HeritageAdminItem } from '../content-adapter';
import type { R2BrowserPage } from '@/features/knowledge/r2-browser-types';

export interface HeritageAudioFolder { prefix: string; publicBase: string }
export interface HeritageAudioFile { key: string; name: string; url: string }

/** Use an existing asset to locate the place; region labels are not storage keys. */
export function heritageAudioFolder(heritage: Pick<HeritageAdminItem,
  'slug' | 'exterior_model_url' | 'interior_model_url' | 'card_image_url' | 'splash_image_url'
  | 'ambient_audio_url' | 'alt_ambient_audio_url' | 'transition_sfx_url' | 'hover_video_url'>): HeritageAudioFolder | null {
  const assets = [heritage.exterior_model_url, heritage.interior_model_url, heritage.card_image_url,
    heritage.splash_image_url, heritage.ambient_audio_url, heritage.alt_ambient_audio_url,
    heritage.transition_sfx_url, heritage.hover_video_url];
  for (const asset of assets) {
    if (!asset) continue;
    try {
      const url = new URL(asset);
      if (url.protocol !== 'https:' || url.username || url.password) continue;
      const parts = url.pathname.split('/').map(decodeURIComponent);
      const storage = parts.indexOf('storage');
      if (storage < 0 || parts[storage + 2] !== heritage.slug) continue;
      const region = parts[storage + 1];
      if (!region || [...parts.slice(0, storage), region, heritage.slug].some(part =>
        part === '.' || part === '..' || /[\\/\u0000-\u001f]/.test(part))) continue;
      return { prefix: `storage/${region}/${heritage.slug}/audio/`,
        publicBase: url.origin + parts.slice(0, storage).map(encodeURIComponent).join('/') };
    } catch { /* An unrelated or malformed asset cannot identify this place's folder. */ }
  }
  return null;
}

/** Read all pages and language subfolders, without leaving this place's audio folder. */
export async function listHeritageAudio(folder: HeritageAudioFolder, token: string,
  signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<HeritageAudioFile[]> {
  const folders = [folder.prefix], visited = new Set<string>(), files = new Map<string, HeritageAudioFile>();
  let requests = 0;
  for (const prefix of folders) {
    if (visited.has(prefix)) continue;
    visited.add(prefix);
    let cursor: string | null = null;
    const cursors = new Set<string>();
    do {
      signal.throwIfAborted();
      if (++requests > 100) throw new Error('Thư mục audio quá lớn. Vui lòng thu gọn thư mục rồi tải lại.');
      const query = new URLSearchParams({ space: 'heritage', prefix });
      if (cursor) query.set('cursor', cursor);
      const response = await fetchImpl(`/api/admin/r2/entries?${query}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal,
      });
      if (!response.ok) throw new Error(response.status === 403
        ? 'Bạn chưa có quyền đọc tài nguyên của di sản này.' : 'Không thể đọc thư mục audio. Vui lòng thử lại.');
      const page = await response.json() as R2BrowserPage;
      if (page.prefix !== prefix || !Array.isArray(page.files) || !Array.isArray(page.folders)
        || (page.nextCursor !== null && typeof page.nextCursor !== 'string')) {
        throw new Error('Danh sách audio trả về không hợp lệ.');
      }
      const safeKey = (key: string) => typeof key === 'string' && key.startsWith(folder.prefix)
        && !key.split('/').some(part => part === '.' || part === '..' || /[\\\u0000-\u001f]/.test(part));
      for (const file of page.files) {
        if (!safeKey(file.key) || !/\.(mp3|wav|ogg|m4a)$/i.test(file.key)) continue;
        files.set(file.key, { key: file.key, name: file.key.slice(folder.prefix.length),
          url: folder.publicBase.replace(/\/$/, '') + '/' + file.key.split('/').map(encodeURIComponent).join('/') });
      }
      for (const child of page.folders) {
        if (safeKey(child.prefix) && child.prefix.endsWith('/') && !folders.includes(child.prefix)) folders.push(child.prefix);
      }
      cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) throw new Error('Không thể tải hết danh sách audio. Vui lòng thử lại.');
      if (cursor) cursors.add(cursor);
    } while (cursor);
  }
  return [...files.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}
