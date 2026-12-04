'use client';
import type { StudioModelPurpose } from '@/types/studio';
import type { StudioSceneBundle } from '../content-adapter';
import { formatFileSize } from '@/features/knowledge/file-policy';
import styles from './studio.module.css';

const filename = (url?: string | null) => { try { return decodeURIComponent(url?.split('/').pop() || 'Chưa có model'); } catch { return url?.split('/').pop() || 'Chưa có model'; } };
export default function StudioAssetsPanel({ models, exterior, interior, pathUrl, busy, dirty, pendingUpload, onBrowse, onUpload, onInherit, onRemovePath, onRetry, onDismissUpload }: {
  models: StudioSceneBundle['models']; exterior?: string | null; interior?: string | null; pathUrl: string | null;
  busy: boolean; dirty: boolean; pendingUpload?: string;
  onBrowse: (purpose: StudioModelPurpose) => void; onUpload: (file: File, purpose: StudioModelPurpose) => void;
  onInherit: () => void; onRemovePath: () => void; onRetry: () => void;
  onDismissUpload: () => void;
}) {
  const world = models?.filter(model => model.format === 'glb' && model.file_url !== pathUrl) ?? [];
  return <>
    <div className={styles['tree-heading']}><span>TÀI NGUYÊN 3D</span></div>
    {[{ label:'Exterior · Ngoại thất', url:exterior }, { label:'Interior · Nội thất', url:interior }].map(asset =>
      <div key={asset.label} className={styles['asset-card']}><strong className={styles['asset-card-title']}>{asset.label}</strong>
        <span className={styles['asset-card-file']} title={asset.url ?? undefined}>{filename(asset.url)}</span>
        <span className={styles['asset-card-meta']}>{asset.url ? 'Model chung của tour' : 'Chưa gán model chung'}</span></div>)}
    {(['world', 'camera_path'] as const).map(purpose => <div key={purpose} className={styles['asset-card']}>
      <strong className={styles['asset-card-title']}>{purpose === 'world' ? 'Model phân cảnh' : 'Camera Path · GLB'}</strong>
      {purpose === 'world' ? world.length ? world.map(model => <div key={model.id}><span className={styles['asset-card-file']} title={model.file_url}>{filename(model.file_url)}</span>
        <span className={styles['asset-card-meta']}>{model.file_size_bytes ? formatFileSize(model.file_size_bytes) : 'Chưa có kích thước'} · GLB</span></div>) : <span className={styles['asset-card-meta']}>Kế thừa model chung của tour</span>
        : <span className={styles['asset-card-file']} title={pathUrl ?? undefined}>{pathUrl ? filename(pathUrl) : 'Chưa có camera path'}</span>}
      <button type="button" className={styles['btn']} disabled={busy || dirty} onClick={() => onBrowse(purpose)}>{purpose === 'world' ? 'Chọn model từ R2' : 'Chọn camera path từ R2'}</button>
      <label className={styles['upload-label']}>{purpose === 'world' ? '+ Tải model GLB' : '+ Tải GLB camera path'}<input aria-label={purpose === 'world' ? 'Tải model phân cảnh' : 'Tải GLB camera path'} type="file" accept=".glb" disabled={busy || dirty || !!pendingUpload}
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onUpload(file, purpose); }} /></label>
      {purpose === 'world' && world.length > 0 && <button type="button" className={styles['btn']} disabled={busy || dirty} onClick={onInherit}>Dùng model chung của tour</button>}
      {purpose === 'camera_path' && pathUrl && <button type="button" className={styles['btn']} disabled={busy} onClick={onRemovePath}>Gỡ camera path</button>}
    </div>)}
    {pendingUpload && <div className={styles['warn-banner']} role="status">Đã tải {pendingUpload} lên R2, chưa gán vào phân cảnh.
      <button type="button" className={styles['btn']} disabled={busy || dirty} onClick={onRetry}>Thử gán lại file đã tải</button>
      <button type="button" className={styles['btn']} disabled={busy} onClick={onDismissUpload}>Chọn file khác</button>
      <small>File đã tải vẫn nằm trên R2; thao tác này chỉ đóng yêu cầu gán.</small></div>}
    {dirty && <p className={styles['editor-note']}>Lưu thay đổi trước khi thay model hoặc tải file mới.</p>}
  </>;
}
