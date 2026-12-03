'use client';
import { useEffect, useState } from 'react';
import { studioClient } from '../heritages/studio-client';
import type { StudioStoryboard, StudioStoryScene } from '@/types/studio';
import styles from './studio.module.css';

export default function StudioStoryboardPanel({ sceneId, revision, busy, dirty, onOpen, onAdd, onOrder }: {
  sceneId: number; revision?: string; busy: boolean; dirty: boolean; onOpen: (id: number) => void;
  onAdd?: () => void; onOrder?: (scene: StudioStoryScene, direction: -1 | 1, board: StudioStoryboard) => Promise<void>;
}) {
  const [board, setBoard] = useState<StudioStoryboard | null>(null), [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0), [loading, setLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    void studioClient.storyboard(sceneId, controller.signal).then(data => { if (!controller.signal.aborted) setBoard(data); })
      .catch(failure => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Không tải được mạch chuyện.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [sceneId, revision, attempt]);
  const scenes = board?.scenes ?? [];
  return <div className={styles['storyboard']} aria-label="Mạch câu chuyện">
    <div className={styles['tree-heading']}><span>MẠCH CÂU CHUYỆN</span><span>{scenes.length}</span></div>
    {error && <div role="alert" className={styles['editor-note']}>{error}<button className={styles['btn']} type="button" onClick={() => setAttempt(value => value + 1)}>Tải lại mạch chuyện</button></div>}
    {loading && <p className={styles['editor-note']} role="status">Đang đọc phân cảnh từ database…</p>}
    <div className={styles['scene-list']}>{scenes.map((scene, index) => <div key={scene.id} className={styles['story-row']}>
      <button type="button" className={`${styles['scene-link']} ${scene.id === sceneId ? styles['scene-link-active'] : ''}`} disabled={busy}
        aria-current={scene.id === sceneId ? 'page' : undefined} onClick={() => onOpen(scene.id)}>
        <span>{scene.sequence < 0 ? 'OV' : String(scene.sequence + 1).padStart(2, '0')}</span><span>{scene.title}<small>
          {scene.duration_sec}s · {scene.camera_mode === 'keyframes' ? `${scene.keyframe_count} góc quay` : scene.camera_mode === 'path' ? 'GLB path' : 'A → B'}{!scene.model_url ? ' · Thiếu model' : ''}</small></span>
      </button>
      {onOrder && scene.sequence >= 0 && <div className={styles['story-order']}>
        {([-1, 1] as const).map(direction => <button type="button" className={styles['btn']} key={direction}
          disabled={busy || dirty || loading || !board?.scenes[index + direction] || board.scenes[index + direction].sequence < 0}
          aria-label={`${direction < 0 ? 'Đưa lên' : 'Đưa xuống'} ${scene.title}`} onClick={() => {
            if (!board) return;
            void onOrder(scene, direction, board).then(() => setAttempt(value => value + 1)).catch(failure => setError(failure instanceof Error ? failure.message : 'Không sắp xếp được.'));
          }}>{direction < 0 ? '↑' : '↓'}</button>)}
      </div>}
    </div>)}</div>
    {onAdd && <button type="button" className={styles['btn']} disabled={busy || dirty || loading || !board} onClick={onAdd}>+ Thêm phân cảnh cùng model</button>}
    <p className={styles['editor-note']}>{scenes.filter(scene => scene.sequence >= 0).reduce((sum, scene) => sum + scene.duration_sec, 0).toFixed(1)}s camera · Lưu phân cảnh trước khi thêm hoặc sắp xếp câu chuyện.</p>
  </div>;
}
