'use client';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Progress, Space } from 'antd';
import { uploadDirect } from '@/features/knowledge/upload-transport';
import { adminApi, jsonBody } from './api';
import { useAdminAccess } from './AdminShell';

const formats = {
  image: { png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp' },
  audio: { mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', m4a:'audio/mp4' },
  video: { mp4:'video/mp4', webm:'video/webm' }, model: { glb:'model/gltf-binary', gltf:'model/gltf+json' },
  caption: { vtt:'text/vtt', srt:'application/x-subrip' },
};
export default function AssetUpload({ purpose, onStored }: { purpose: keyof typeof formats; onStored: (url: string) => void }) {
  const { can } = useAdminAccess(), input = useRef<HTMLInputElement>(null), controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false), [percent, setPercent] = useState(0), [error, setError] = useState('');
  useEffect(() => () => controller.current?.abort(), []);
  async function upload(file: File) {
    if (busy) return;
    const type = (formats[purpose] as Record<string,string>)[file.name.split('.').pop()?.toLowerCase() ?? ''];
    if (!type || file.size <= 0 || file.size > 512 * 1024 * 1024) { setError('Choose a supported non-empty file up to 512 MiB.'); return; }
    const current = new AbortController(); controller.current = current; setBusy(true); setError(''); setPercent(0);
    try {
      const ticket = await adminApi<{ upload_id:string; object_key:string; upload_url:string; headers:Record<string,string>; expires_at:string }>('/assets/uploads',
        { method:'POST', ...jsonBody({ purpose,filename:file.name,content_type:type,size_bytes:file.size }),signal:current.signal });
      await uploadDirect({ uploadId:ticket.upload_id,objectKey:ticket.object_key,uploadUrl:ticket.upload_url,requiredHeaders:ticket.headers,
        method:'PUT',expiresIn:600,sessionExpiresAt:ticket.expires_at },file,current.signal,event => setPercent(Math.min(95,Math.round(event.loaded/file.size*95))));
      const result = await adminApi<{ public_url:string }>(`/assets/uploads/${ticket.upload_id}/complete`,{ method:'POST',signal:current.signal });
      if (!current.signal.aborted) { onStored(result.public_url); setPercent(100); }
    } catch (failure) { if (!current.signal.aborted) setError(failure instanceof Error ? failure.message : 'Asset upload failed.'); }
    finally { if (controller.current === current) { setBusy(false); controller.current=null; } }
  }
  const allowed = purpose === 'model' ? can('scene.manage') : purpose === 'audio' || purpose === 'caption' ? can('audio.manage')
    : can('heritage.manage') || can('highlight.create') || can('scene.manage');
  if (!can('storage.upload') || !allowed) return null;
  return <div><Space><Button loading={busy} onClick={() => input.current?.click()}>Upload {purpose}</Button>{busy && <Button onClick={() => controller.current?.abort()}>Cancel</Button>}</Space>
    <input ref={input} type="file" hidden accept={Object.keys(formats[purpose]).map(ext => '.'+ext).join(',')} onChange={event => { const file=event.target.files?.[0]; event.target.value=''; if(file) void upload(file); }} />
    {percent > 0 && <Progress percent={percent} size="small" />}{error && <Alert type="error" message={error} role="alert" />}</div>;
}
