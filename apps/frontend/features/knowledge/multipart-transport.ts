import { adminApi } from '@/features/admin/api';
import type { DirectUpload } from './upload-transport';

interface MultipartStatus { state: string; part_size: number; size_bytes: number; parts: { part_number: number; etag: string; size: number }[] }
/** Resume verified parts, refresh signatures on retries, never send JWTs to R2. */
export function createMultipartUpload(upload: DirectUpload,request:typeof adminApi=adminApi): DirectUpload {
  return async (ticket, file, signal, progress) => {
    const root = '/uploads/multipart/' + encodeURIComponent(ticket.uploadId);
    const status = await request<MultipartStatus>(root, { signal });
    if (!ticket.multipart || status.size_bytes !== file.size || status.part_size !== ticket.multipart.partSize) throw new Error('Multipart session does not match this file.');
    if (status.state === 'stored' || status.state === 'completing') return;
    if (status.state !== 'open') throw new Error('Multipart upload is no longer open.');
    let completed = 0;
    for (let number = 1; number <= ticket.multipart.partCount; number++) {
      signal.throwIfAborted();
      const start = (number - 1) * status.part_size, size = Math.min(file.size - start, status.part_size);
      const existing = status.parts.find(part => part.part_number === number && part.size === size && part.etag);
      if (!existing) {
        let success = false;
        for (let attempt = 0; attempt < 3; attempt++) {
          signal.throwIfAborted();
          try {
            const signed = await request<{ url: string; part_number: number; expires_in: number }>(`${root}/parts/${number}`, { method: 'POST', signal });
            if (signed.part_number !== number) throw new Error('Part signature does not match the requested part.');
            const part = new File([file.slice(start, start + size)], file.name, { type: file.type });
            await upload({ ...ticket, multipart: undefined, uploadTransport: 'direct', uploadUrl: signed.url, requiredHeaders: {} }, part, signal,
              event => progress({ loaded: completed + event.loaded, total: file.size }));
            success = true; break;
          } catch (error) { if (signal.aborted || attempt === 2) throw error; }
        }
        if (!success) throw new Error('Part upload failed.');
      }
      completed += size; progress({ loaded: completed, total: file.size });
    }
  };
}
