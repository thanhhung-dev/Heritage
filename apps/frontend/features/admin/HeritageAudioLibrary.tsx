'use client';

import { useEffect, useState } from 'react';
import { adminToken } from '@/features/admin-auth/admin-session';
import { listHeritageAudio, type HeritageAudioFile, type HeritageAudioFolder } from './heritages/audio-library';
import styles from './studio/studio.module.css';

export default function HeritageAudioLibrary({ folder, title, value, disabled, onSelect }: {
  folder: HeritageAudioFolder | null; title: string; value?: string; disabled: boolean;
  onSelect: (url: string) => void;
}) {
  const [state, setState] = useState<{ folder: string; files: HeritageAudioFile[]; loading: boolean; error: string }>();
  const [version, setVersion] = useState(0);
  const prefix = folder?.prefix, publicBase = folder?.publicBase;
  const key = `${publicBase ?? ''}|${prefix ?? ''}`;
  useEffect(() => {
    if (!prefix || !publicBase) return;
    const controller = new AbortController();
    setState({ folder: key, files: [], loading: true, error: '' });
    const token = adminToken();
    if (!token) {
      setState({ folder: key, files: [], loading: false, error: 'Vui lòng đăng nhập lại để xem audio.' });
      return;
    }
    void listHeritageAudio({ prefix, publicBase }, token, controller.signal).then(files => {
      if (!controller.signal.aborted) setState({ folder: key, files, loading: false, error: '' });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ folder: key, files: [], loading: false,
        error: error instanceof Error ? error.message : 'Không thể tải danh sách audio.' });
    });
    return () => controller.abort();
  }, [prefix, publicBase, key, version]);
  const current = state?.folder === key ? state : undefined;
  return <section className={styles['card']} aria-label="Audio có sẵn theo địa điểm" aria-busy={!!folder && (!current || current.loading)}>
    <div className={styles['inspector-head']}>
      <h2 className={styles['inspector-title']}>Audio có sẵn · {title}</h2>
      {folder && <button type="button" className={styles['btn']} disabled={current?.loading} onClick={() => setVersion(v => v + 1)}>Tải lại</button>}
    </div>
    {!folder ? <p>Chưa xác định được thư mục audio từ tài nguyên của địa điểm này. Bạn vẫn có thể tải tệp mới lên.</p>
      : <>
        {(!current || current.loading) ? <p role="status">Đang tìm audio của địa điểm…</p>
          : current.error ? <p role="alert">{current.error}</p>
          : current.files.length === 0 ? <p>Chưa có tệp audio trong thư mục của địa điểm này.</p>
          : <div className={styles['field']}>
            <label htmlFor="heritage-audio-file">Chọn tệp thuyết minh có sẵn</label>
            <select id="heritage-audio-file" className={styles['select']} disabled={disabled}
              value={current.files.some(file => file.url === value) ? value : ''}
              onChange={event => { if (event.target.value) onSelect(event.target.value); }}>
              <option value="">Chọn audio cho bản thuyết minh</option>
              {current.files.map(file => <option key={file.key} value={file.url}>{file.name}</option>)}
            </select>
            <small>{disabled ? 'Thêm bản thuyết minh ở bên dưới để chọn tệp cho phân cảnh.' : 'Chọn tệp rồi bấm Lưu để gắn vào phân cảnh. Tệp gốc được giữ nguyên.'}</small>
          </div>}
      </>}
  </section>;
}
