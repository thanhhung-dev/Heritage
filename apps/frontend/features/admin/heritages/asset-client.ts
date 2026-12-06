import { uploadDirect } from '@/features/knowledge/upload-transport';
import { adminApi, jsonBody } from '../api';

export const assetFormats = {
  image: { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' },
  logo: { png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml' },
  audio: { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4' },
  video: { mp4: 'video/mp4', webm: 'video/webm' },
  model: { glb: 'model/gltf-binary', splat: 'application/octet-stream', sog: 'application/octet-stream' },
  caption: { vtt: 'text/vtt' },
  environment: { hdr: 'image/vnd.radiance' },
} as const;
export type AssetPurpose = keyof typeof assetFormats;

export async function uploadHeritageAsset(file: File, purpose: AssetPurpose, signal: AbortSignal,
  onProgress: (percent: number) => void) {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const contentType = (assetFormats[purpose] as Record<string, string>)[extension];
  if (!contentType || file.size <= 0 || file.size > 512 * 1024 ** 2) throw new Error('Choose a supported non-empty asset up to 512 MiB.');
  const ticket = await adminApi<{ upload_id: string; object_key: string; upload_url: string;
    headers: Record<string, string>; expires_at: string }>('/assets/uploads', {
    method: 'POST', ...jsonBody({ purpose, filename: file.name, content_type: contentType, size_bytes: file.size }), signal,
  });
  await uploadDirect({ uploadId: ticket.upload_id, objectKey: ticket.object_key, uploadUrl: ticket.upload_url,
    requiredHeaders: ticket.headers, method: 'PUT', expiresIn: 600, sessionExpiresAt: ticket.expires_at },
  file, signal, event => onProgress(Math.min(95, Math.round(event.loaded / file.size * 95))));
  const stored = await adminApi<{ public_url: string; object_key: string }>(`/assets/uploads/${ticket.upload_id}/complete`, { method: 'POST', signal });
  onProgress(100);
  return { ...stored, upload_id: ticket.upload_id };
}
