'use client';
import type { StudioModelPurpose } from '@/types/studio';
import type { StudioPickerTarget } from './StudioModelPicker';
import type { StudioSceneBundle } from '../content-adapter';
import { formatFileSize } from '@/features/knowledge/file-policy';
import styles from './studio.module.css';

const filename = (url?: string | null) => { try { return decodeURIComponent(url?.split('/').pop() || 'No model assigned'); } catch { return url?.split('/').pop() || 'No model assigned'; } };
export default function StudioAssetsPanel({ models, exterior, interior, pathUrl, busy, dirty, pendingUpload, onBrowse, onUpload, onInherit, onDetachModel, onRemovePath, onRetry, onDismissUpload }: {
  models: StudioSceneBundle['models']; exterior?: string | null; interior?: string | null; pathUrl: string | null;
  busy: boolean; dirty: boolean; pendingUpload?: string;
  onBrowse: (purpose: StudioPickerTarget) => void; onUpload: (file: File, purpose: StudioModelPurpose) => void;
  onInherit: () => void; onDetachModel?: (modelId: number) => void; onRemovePath: () => void; onRetry: () => void;
  onDismissUpload: () => void;
}) {
  const world = models?.filter(model => model.format === 'glb' && model.file_url !== pathUrl) ?? [];
  return <>
    <div className={styles['tree-heading']}><span>SHARED HERITAGE 3D</span></div>
    {([
      { target: 'exterior' as const, label: 'Exterior (All scenes)', url: exterior },
      { target: 'interior' as const, label: 'Interior (Indoor scenes)', url: interior },
    ]).map(asset =>
      <div key={asset.target} className={styles['asset-card']}>
        <strong className={styles['asset-card-title']}>{asset.label}</strong>
        <span className={styles['asset-card-file']} title={asset.url ?? undefined}>{filename(asset.url)}</span>
        <span className={styles['asset-card-meta']}>{asset.url ? 'Shared across heritage' : 'No shared model'}</span>
        <button type="button" className={styles['btn']} disabled={busy || dirty} onClick={() => onBrowse(asset.target)}>
          {asset.url ? `Change ${asset.target}` : `Select ${asset.target}`}
        </button>
      </div>)}
    <div className={styles['tree-heading']}><span>SCENE OVERRIDE</span></div>
    {(['world', 'camera_path'] as const).map(purpose => <div key={purpose} className={styles['asset-card']}>
      <strong className={styles['asset-card-title']}>{purpose === 'world' ? 'Scene Override Model' : 'Camera Path · GLB'}</strong>
      {purpose === 'world' ? world.length ? world.map(model => <div key={model.id}><span className={styles['asset-card-file']} title={model.file_url}>{filename(model.file_url)}</span>
        <span className={styles['asset-card-meta']}>{model.file_size_bytes ? formatFileSize(model.file_size_bytes) : 'Unknown size'} · {model.format.toUpperCase()}</span>
        {onDetachModel && <button type="button" className={styles['btn']} disabled={busy || dirty} onClick={() => onDetachModel(model.id)}>Detach from scene</button>}</div>) : <span className={styles['asset-card-meta']}>Inherits shared tour model</span>
        : <span className={styles['asset-card-file']} title={pathUrl ?? undefined}>{pathUrl ? filename(pathUrl) : 'No camera path'}</span>}
      <button type="button" className={styles['btn']} disabled={busy || dirty} onClick={() => onBrowse(purpose)}>{purpose === 'world' ? 'Browse 3D Library / R2' : 'Browse R2 camera paths'}</button>
      <label className={styles['upload-label']}>{purpose === 'world' ? '+ Upload GLB model' : '+ Upload GLB camera path'}<input aria-label={purpose === 'world' ? 'Upload scene model' : 'Upload GLB camera path'} type="file" accept=".glb" disabled={busy || dirty || !!pendingUpload}
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onUpload(file, purpose); }} /></label>
      {purpose === 'world' && world.length > 0 && <button type="button" className={styles['btn']} disabled={busy || dirty} onClick={onInherit}>Use shared tour model</button>}
      {purpose === 'camera_path' && pathUrl && <button type="button" className={styles['btn']} disabled={busy} onClick={onRemovePath}>Remove camera path</button>}
    </div>)}
    {pendingUpload && <div className={styles['warn-banner']} role="status">Uploaded {pendingUpload} to R2, not yet attached to scene.
      <button type="button" className={styles['btn']} disabled={busy || dirty} onClick={onRetry}>Retry attach</button>
      <button type="button" className={styles['btn']} disabled={busy} onClick={onDismissUpload}>Choose another file</button>
      <small>The uploaded file remains on R2; this only dismisses the attach prompt.</small></div>}
    {dirty && <p className={styles['editor-note']}>Save changes before switching models or uploading a new file.</p>}
  </>;
}
