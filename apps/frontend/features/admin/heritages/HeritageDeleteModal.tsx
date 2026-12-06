'use client';

import type { DataSourceMode, HeritageAdminItem } from '../content-adapter';
import styles from './heritages.module.css';

interface HeritageDeleteModalProps {
  heritage: HeritageAdminItem | null;
  source: DataSourceMode;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (heritage: HeritageAdminItem) => void;
}

export default function HeritageDeleteModal({
  heritage,
  source,
  busy,
  onCancel,
  onConfirm,
}: HeritageDeleteModalProps) {
  if (!heritage) return null;

  const statusLabel =
    heritage.publish_state === 'published'
      ? 'Published'
      : heritage.publish_state === 'pending_review'
        ? 'Pending Review'
        : 'Draft';

  return (
    <div
      className={styles['modal-backdrop']}
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-heritage-title"
      onClick={() => !busy && onCancel()}
    >
      <div className={styles['modal-card']} onClick={event => event.stopPropagation()}>
        <div className={styles['modal-warn-icon']} aria-hidden="true">
          !
        </div>
        <h2 id="delete-heritage-title" className={styles['modal-title']}>
          Xóa di sản này?
        </h2>
        <p className={styles['modal-desc']}>
          Bạn sắp xóa “{heritage.title}” khỏi thư viện. Hành động này không thể hoàn tác.
        </p>

        <div className={styles['affected-card']}>
          <div className={styles['thumb']}>
            {heritage.card_image_url?.startsWith('http') ? (
              <img src={heritage.card_image_url} alt={heritage.title} />
            ) : (
              <span>3D</span>
            )}
          </div>
          <div>
            <div className={styles['heritage-name']}>{heritage.title}</div>
            <div className={styles['heritage-slug']}>
              {heritage.slug} · {statusLabel}
              {source === 'mock' ? ' · Dữ liệu mẫu' : ''}
            </div>
          </div>
        </div>

        <div className={styles['affected-scenes']}>
          <strong>{heritage.scene_count} phân cảnh sẽ bị xóa cùng di sản</strong>
          <span>Bao gồm cấu hình tour, hotspots và liên kết mô hình GLB.</span>
        </div>

        <p className={styles['field-hint']}>
          Di sản đã xóa sẽ không còn hiển thị trong thư viện.
        </p>

        <div className={styles['modal-actions']}>
          <button
            type="button"
            className={styles['btn']}
            disabled={busy}
            onClick={onCancel}
          >
            Hủy
          </button>
          <button
            type="button"
            className={`${styles['btn']} ${styles['btn-danger']}`}
            disabled={busy}
            onClick={() => onConfirm(heritage)}
          >
            {busy ? 'Đang xóa…' : 'Xóa di sản'}
          </button>
        </div>
      </div>
    </div>
  );
}
