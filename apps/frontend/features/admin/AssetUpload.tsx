'use client';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Progress, Space } from 'antd';
import { useAdminAccess } from './AdminShell';
import { assetFormats as formats, uploadHeritageAsset } from './heritages/asset-client';

export default function AssetUpload({ purpose, onStored }: { purpose: keyof typeof formats; onStored: (url: string) => void }) {
  const { can } = useAdminAccess(), input = useRef<HTMLInputElement>(null), controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false), [percent, setPercent] = useState(0), [error, setError] = useState('');
  useEffect(() => () => controller.current?.abort(), []);
  async function upload(file: File) {
    if (busy) return;
    const current = new AbortController(); controller.current = current; setBusy(true); setError(''); setPercent(0);
    try {
      const result = await uploadHeritageAsset(file, purpose, current.signal, setPercent);
      if (!current.signal.aborted) onStored(result.public_url);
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
