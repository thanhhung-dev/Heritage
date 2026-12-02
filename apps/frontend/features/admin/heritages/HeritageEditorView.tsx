'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildMediaAssetSlots,
  REGIONS,
  slugifyVietnamese,
  validateHeritageForPublish,
  type HeritageAdminItem,
  type MediaAssetSlot,
  type PublishState,
} from '../content-adapter';
import styles from './heritages.module.css';
import { uploadHeritageAsset } from './asset-client';

interface HeritageEditorViewProps {
  mode: 'create' | 'edit';
  initial: HeritageAdminItem;
  busy: boolean;
  onCancel: () => void;
  onSaveDraft: (item: HeritageAdminItem) => Promise<void>;
  onPublish: (item: HeritageAdminItem) => Promise<void>;
}

export default function HeritageEditorView({
  mode,
  initial,
  busy,
  onCancel,
  onSaveDraft,
  onPublish,
}: HeritageEditorViewProps) {
  const uploadController = useRef<AbortController | null>(null);
  useEffect(() => () => uploadController.current?.abort(), []);
  const [tab, setTab] = useState<'general' | 'media'>('general');
  const [draft, setDraft] = useState<HeritageAdminItem>(initial);
  const [slugTouched, setSlugTouched] = useState(mode === 'edit');
  const [savedLabel, setSavedLabel] = useState(() => {
    const dt = new Date(initial.updated_at);
    if (Number.isNaN(dt.getTime())) return 'Chưa lưu';
    return `Đã lưu ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  });
  const [saveError, setSaveError] = useState('');
  const [slotErrors, setSlotErrors] = useState<Record<string, string>>({});
  const [uploadingSlot, setUploadingSlot] = useState<{ key: string; progress: number; filename: string } | null>(null);
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});

  const validation = useMemo(() => validateHeritageForPublish(draft), [draft]);
  const mediaSlots = useMemo(() => buildMediaAssetSlots(draft), [draft]);

  const mediaCounts = useMemo(() => {
    let ready = 0;
    let missing = 0;
    let errors = 0;
    for (const slot of mediaSlots) {
      if (slotErrors[slot.key]) errors += 1;
      else if (uploadingSlot?.key === slot.key) continue;
      else if (slot.url) ready += 1;
      else missing += 1;
    }
    return { ready, uploading: uploadingSlot ? 1 : 0, errors, missing };
  }, [mediaSlots, slotErrors, uploadingSlot]);

  function updateField<K extends keyof HeritageAdminItem>(key: K, value: HeritageAdminItem[K]) {
    setDraft(prev => {
      const next = { ...prev, [key]: value };
      if (key === 'title' && !slugTouched && typeof value === 'string') {
        next.slug = slugifyVietnamese(value);
      }
      return next;
    });
  }

  function toggleLanguage(lang: 'vi' | 'en') {
    setDraft(prev => {
      const exists = prev.languages.includes(lang);
      const nextLangs = exists ? prev.languages.filter(l => l !== lang) : [...prev.languages, lang];
      return { ...prev, languages: nextLangs };
    });
  }

  async function handlePickFile(slot: MediaAssetSlot, file: File | undefined) {
    if (!file || uploadController.current) return;
    const controller = new AbortController(); uploadController.current = controller;
    setSlotErrors(previous => ({ ...previous, [slot.key]: '' }));
    setUploadingSlot({ key: slot.key, progress: 0, filename: file.name });
    try {
      const stored = await uploadHeritageAsset(file, slot.kind, controller.signal,
        progress => setUploadingSlot({ key: slot.key, progress, filename: file.name }));
      if (!controller.signal.aborted) updateField(slot.key, stored.public_url);
    } catch (failure) {
      if (!controller.signal.aborted) setSlotErrors(previous => ({ ...previous,
        [slot.key]: failure instanceof Error ? failure.message : 'Upload failed.' }));
    } finally {
      if (uploadController.current === controller) {
        uploadController.current = null;
        if (!controller.signal.aborted) setUploadingSlot(null);
      }
    }
  }

  function clearSlot(slot: MediaAssetSlot) {
    setSlotErrors(prev => {
      const copy = { ...prev };
      delete copy[slot.key];
      return copy;
    });
    updateField(slot.key, null);
  }

  async function handleSaveDraft() {
    setSaveError('');
    try {
      await onSaveDraft(draft);
      const now = new Date();
      setSavedLabel(`Saved ${now.toLocaleTimeString()}`);
    } catch (error) { setSaveError(error instanceof Error ? error.message : 'Unable to save heritage.'); }
  }
  async function handlePublish() {
    setSaveError('');
    try { await onPublish({ ...draft, publish_state: 'published' }); }
    catch (error) { setSaveError(error instanceof Error ? error.message : 'Unable to publish heritage.'); }
  }

  const leftSlots = mediaSlots.slice(0, 4);
  const rightSlots = mediaSlots.slice(4);

  function renderAssetCard(slot: MediaAssetSlot) {
    const err = slotErrors[slot.key];
    const isUploading = uploadingSlot?.key === slot.key;
    const hasFile = Boolean(slot.url);
    const badgeClass = err
      ? styles['badge-error']
      : isUploading
        ? styles['badge-uploading']
        : hasFile
          ? styles['badge-published']
          : slot.required
            ? styles['badge-review']
            : styles['badge-draft'];
    const badgeText = err
      ? 'Sai định dạng'
      : isUploading
        ? `Đang tải ${uploadingSlot.progress}%`
        : slot.status === 'optimized'
          ? 'Đã tối ưu'
          : hasFile
            ? 'Đã tải lên'
            : slot.required
              ? 'Thiếu tệp'
              : 'Chưa có tệp';

    return (
      <div className={styles['asset-card']} key={slot.key}>
        <div className={styles['asset-header']}>
          <h3 className={styles['asset-title']}>
            {slot.label}
            {slot.required ? ' *' : ''}
          </h3>
          <span className={`${styles['badge']} ${badgeClass}`}>{badgeText}</span>
        </div>

        <input
          ref={el => {
            fileInputs.current[slot.key] = el;
          }}
          type="file"
          accept={slot.accept}
          className={styles['hidden-file-input']}
          onChange={event => {
            void handlePickFile(slot, event.target.files?.[0]);
            event.target.value = '';
          }}
        />

        {isUploading ? (
          <div className={styles['asset-info']}>
            <div className={styles['asset-filename']}>{uploadingSlot.filename}</div>
            <div className={styles['asset-meta']}>{slot.maxSizeLabel}</div>
            <div className={styles['progress-track']}>
              <div className={styles['progress-fill']} style={{ width: `${uploadingSlot.progress}%` }} />
            </div>
            <div className={styles['asset-actions']}>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-sm']}`}
                onClick={() => setUploadingSlot(null)}
              >
                Hủy tải
              </button>
            </div>
          </div>
        ) : hasFile && !err ? (
          <>
            {slot.kind === 'audio' ? (
              <>
                <div className={styles['asset-filename']}>{slot.filename}</div>
                <div className={styles['asset-meta']}>{slot.meta}</div>
                <div className={styles['audio-preview-bar']}>
                  <span>▷</span>
                  <span style={{ flex: 1, height: 4, background: '#dedbd2', borderRadius: 4 }} />
                  <span>{slot.code === 'TransitionSFX' ? '00:00 / 00:03' : '00:00 / 02:40'}</span>
                  <span>♪</span>
                </div>
                <div className={styles['asset-actions']}>
                  <button
                    type="button"
                    className={`${styles['btn']} ${styles['btn-sm']}`}
                    onClick={() => fileInputs.current[slot.key]?.click()}
                  >
                    Thay tệp
                  </button>
                  <button
                    type="button"
                    className={`${styles['btn']} ${styles['btn-sm']}`}
                    onClick={() => clearSlot(slot)}
                  >
                    Xóa
                  </button>
                </div>
              </>
            ) : (
              <div className={styles['asset-body']}>
                <div className={styles['asset-preview-box']}>
                  {slot.url?.startsWith('http') && slot.kind === 'image' ? (
                    <img src={slot.url} alt={slot.label} />
                  ) : (
                    <span>{slot.kind === 'model' ? 'GLB 3D' : slot.kind.toUpperCase()}</span>
                  )}
                </div>
                <div className={styles['asset-info']}>
                  <div className={styles['asset-filename']}>{slot.filename}</div>
                  <div className={styles['asset-meta']}>{slot.meta}</div>
                  {slot.worldSize && (
                    <div className={styles['asset-meta']}>Kích thước thế giới: {slot.worldSize}</div>
                  )}
                  {slot.badges && slot.badges.length > 0 && (
                    <div className={styles['tech-badges']}>
                      {slot.badges.map(b => (
                        <span key={b} className={styles['tech-badge']}>
                          {b}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className={styles['asset-actions']}>
                    <button
                      type="button"
                      className={`${styles['btn']} ${styles['btn-sm']}`}
                      onClick={() => fileInputs.current[slot.key]?.click()}
                    >
                      Thay tệp
                    </button>
                    <button
                      type="button"
                      className={`${styles['btn']} ${styles['btn-sm']}`}
                      onClick={() => clearSlot(slot)}
                    >
                      Xóa
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div className={styles['field-hint']}>{slot.hint}</div>
          </>
        ) : (
          <>
            {err && <div className={styles['field-hint-warn']}>! {err}</div>}
            <div className={styles['dropzone']}>
              <div>
                <div className={styles['asset-filename']}>↑ Kéo thả tệp vào đây</div>
                <div className={styles['asset-meta']}>{slot.maxSizeLabel}</div>
              </div>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-sm']}`}
                onClick={() => fileInputs.current[slot.key]?.click()}
              >
                {slot.kind === 'model' ? 'Chọn GLB' : 'Chọn tệp'}
              </button>
            </div>
            <div className={styles['field-group']}>
              <label className={styles['field-label']} htmlFor={`url-${slot.key}`}>
                Hoặc nhập URL / R2 object key
              </label>
              <input
                id={`url-${slot.key}`}
                className={styles['input']}
                placeholder="https://... hoặc r2://heritage/..."
                value={slot.url ?? ''}
                onChange={event => updateField(slot.key, event.target.value.trim() || null)}
              />
            </div>
            {slot.required && !hasFile && (
              <div className={styles['field-hint-warn']}>
                ! Cần {slot.code} trước khi xuất bản trải nghiệm.
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className={styles['page']}>
      <header className={styles['action-bar']}>
        <div>
          <div className={styles['breadcrumb']}>
            <button type="button" className={styles['breadcrumb-link']} onClick={onCancel}>
              Tours di sản
            </button>
            <span>/</span>
            <span>Module 1</span>
            <span>/</span>
            <span>
              {mode === 'create' ? 'Tạo mới' : tab === 'media' ? 'Media & 3D' : 'Chỉnh sửa'}
            </span>
          </div>
          <div className={styles['title-row']}>
            <h1 className={styles['title']}>
              {mode === 'create'
                ? 'Tạo di sản mới'
                : draft.headline || draft.title || 'Chỉnh sửa di sản'}
            </h1>
            <span
              className={`${styles['badge']} ${
                draft.publish_state === 'published'
                  ? styles['badge-published']
                  : draft.publish_state === 'pending_review'
                    ? styles['badge-review']
                    : styles['badge-draft']
              }`}
            >
              {draft.publish_state === 'published'
                ? 'Đã xuất bản'
                : draft.publish_state === 'pending_review'
                  ? 'Chờ duyệt'
                  : 'Bản nháp'}
            </span>
          </div>
        </div>

        <div className={styles['bar-actions']}>
          <span className={styles['saved-meta']}>{saveError ? <span role="alert">{saveError}</span> : savedLabel}</span>
          <button type="button" className={styles['btn']} disabled={busy || Boolean(uploadingSlot)} onClick={onCancel}>
            Hủy
          </button>
          <button
            type="button"
            className={styles['btn']}
            disabled={busy || !draft.title.trim() || !draft.slug.trim()}
            onClick={() => void handleSaveDraft()}
          >
            {busy ? 'Đang lưu…' : 'Lưu bản nháp'}
          </button>
          <button
            type="button"
            className={`${styles['btn']} ${styles['btn-primary']}`}
            disabled={busy || !validation.canPublish}
            title={validation.canPublish ? 'Xuất bản di sản' : validation.missingItems.join(' · ')}
            onClick={() => void handlePublish()}
          >
            Xuất bản
          </button>
        </div>
      </header>

      {!validation.canPublish && (
        <div className={styles['validation-banner']} role="status">
          ! Chưa thể xuất bản: {validation.missingItems.join(', ')}. Bạn vẫn có thể lưu bản nháp để hoàn thiện sau.
        </div>
      )}

      {mode === 'edit' && (
        <div className={styles['tabs-bar']}>
          <div className={styles['tabs-group']} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'general'}
              className={`${styles['tab-btn']} ${tab === 'general' ? styles['tab-btn-active'] : ''}`}
              onClick={() => setTab('general')}
            >
              Thông tin chung
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'media'}
              className={`${styles['tab-btn']} ${tab === 'media' ? styles['tab-btn-active'] : ''}`}
              onClick={() => setTab('media')}
            >
              Media &amp; 3D · 9 tài sản
            </button>
          </div>
          <div className={styles['tabs-meta']}>
            {tab === 'general'
              ? 'Các trường có * là bắt buộc'
              : `${mediaCounts.ready} tệp sẵn sàng · ${mediaCounts.uploading} đang tải · ${mediaCounts.errors} lỗi · ${mediaCounts.missing} chưa có`}
          </div>
        </div>
      )}

      {tab === 'general' || mode === 'create' ? (
        <div className={styles['editor-grid']}>
          <div className={styles['editor-col']}>
            <section className={styles['section-card']}>
              <h2 className={styles['section-title']}>
                {mode === 'create' ? 'Bắt đầu với câu chuyện của di sản' : 'Thông tin di sản'}
              </h2>
              <p className={styles['section-desc']}>
                {mode === 'create'
                  ? 'Điền nội dung giới thiệu. Bạn có thể hoàn thiện sau trong bản nháp.'
                  : 'Nội dung hiển thị trên trang giới thiệu và trong trải nghiệm.'}
              </p>

              <div className={styles['field-group']}>
                <label className={styles['field-label']} htmlFor="heritage-title">
                  Tiêu đề (Title) *
                </label>
                <input
                  id="heritage-title"
                  className={styles['input']}
                  maxLength={120}
                  placeholder="Ví dụ: Hoàng thành Huế"
                  value={draft.title}
                  onChange={event => updateField('title', event.target.value)}
                />
                <span className={styles['field-hint']}>Bắt buộc · Tên rõ ràng, không quá 120 ký tự.</span>
              </div>

              <div className={styles['field-group']}>
                <label className={styles['field-label']} htmlFor="heritage-slug">
                  Đường dẫn (Slug) *
                </label>
                <input
                  id="heritage-slug"
                  className={styles['input']}
                  placeholder="hoang-thanh-hue"
                  value={draft.slug}
                  onChange={event => {
                    setSlugTouched(true);
                    updateField('slug', slugifyVietnamese(event.target.value));
                  }}
                />
                <span className={`${styles['field-hint']} ${draft.slug ? styles['field-hint-ok'] : ''}`}>
                  {draft.slug
                    ? `✓ Đường dẫn khả dụng · Xem trước: /di-san/${draft.slug}`
                    : 'Xem trước: /di-san/[slug-tu-tieu-de] · Có thể chỉnh sửa'}
                </span>
              </div>

              <div className={styles['field-group']}>
                <label className={styles['field-label']} htmlFor="heritage-tagline">
                  Tagline
                </label>
                <input
                  id="heritage-tagline"
                  className={styles['input']}
                  placeholder="Câu mô tả ngắn gọn xuất hiện trên thẻ di sản"
                  value={draft.tagline}
                  onChange={event => updateField('tagline', event.target.value)}
                />
              </div>

              <div className={styles['field-group']}>
                <label className={styles['field-label']} htmlFor="heritage-headline">
                  Headline *
                </label>
                <input
                  id="heritage-headline"
                  className={styles['input']}
                  placeholder="Hoàng thành Huế · Dấu ấn kinh kỳ"
                  value={draft.headline}
                  onChange={event => updateField('headline', event.target.value)}
                />
              </div>

              <div className={styles['field-group']}>
                <label className={styles['field-label']} htmlFor="heritage-desc">
                  Mô tả (Description) *
                </label>
                <textarea
                  id="heritage-desc"
                  className={styles['textarea']}
                  placeholder="Giới thiệu bối cảnh lịch sử, kiến trúc và giá trị văn hóa của di sản..."
                  value={draft.description}
                  onChange={event => updateField('description', event.target.value)}
                />
              </div>
            </section>

            <section className={styles['section-card']}>
              <h2 className={styles['section-title']}>
                {mode === 'create' ? 'Trước khi xuất bản' : 'Nguyên tắc biên tập'}
              </h2>
              {mode === 'create' ? (
                <>
                  <div className={styles['checklist']}>
                    {validation.checklist.map(item => (
                      <div key={item.id} className={item.done ? styles['check-done'] : styles['check-todo']}>
                        {item.done ? '✓' : '○'} {item.label}
                      </div>
                    ))}
                  </div>
                  <p className={styles['field-hint']}>
                    Di sản mới chưa công khai. Lưu bản nháp để tiếp tục hoàn thiện.
                  </p>
                </>
              ) : (
                <div className={styles['field-hint']}>
                  <div>• Giữ nội dung ngắn gọn, chính xác và có nguồn kiểm chứng.</div>
                  <div>• Ảnh và mô hình minh họa không thay thế tư liệu lịch sử.</div>
                  <div>• Bản nháp chỉ hiển thị với đội ngũ quản trị.</div>
                </div>
              )}
            </section>
          </div>

          <div className={styles['editor-col']}>
            <section className={styles['section-card']}>
              <h2 className={styles['section-title']}>
                {mode === 'create' ? 'Vị trí di sản' : 'Vị trí & ngôn ngữ'}
              </h2>
              <div className={styles['field-group']}>
                <label className={styles['field-label']} htmlFor="heritage-region">
                  Vùng miền (Region) *
                </label>
                <select
                  id="heritage-region"
                  className={styles['select']}
                  value={draft.region}
                  onChange={event => updateField('region', event.target.value)}
                >
                  {REGIONS.map(region => (
                    <option key={region} value={region}>
                      {region}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles['coord-row']}>
                <div className={styles['field-group']}>
                  <label className={styles['field-label']} htmlFor="heritage-lat">
                    Vĩ độ (Lat) *
                  </label>
                  <input
                    id="heritage-lat"
                    type="number"
                    step="0.0001"
                    className={styles['input']}
                    value={draft.lat ?? ''}
                    onChange={event =>
                      updateField('lat', event.target.value === '' ? null : Number(event.target.value))
                    }
                  />
                </div>
                <div className={styles['field-group']}>
                  <label className={styles['field-label']} htmlFor="heritage-lng">
                    Kinh độ (Lng) *
                  </label>
                  <input
                    id="heritage-lng"
                    type="number"
                    step="0.0001"
                    className={styles['input']}
                    value={draft.lng ?? ''}
                    onChange={event =>
                      updateField('lng', event.target.value === '' ? null : Number(event.target.value))
                    }
                  />
                </div>
                <div className={styles['field-group']}>
                  <label className={styles['field-label']} htmlFor="heritage-zoom">
                    Map Zoom
                  </label>
                  <input
                    id="heritage-zoom"
                    type="number"
                    min={4}
                    max={20}
                    className={styles['input']}
                    value={draft.map_zoom}
                    onChange={event => updateField('map_zoom', Number(event.target.value) || 16)}
                  />
                </div>
              </div>

              {mode === 'edit' && (
                <>
                  <div className={styles['minimap']}>
                    <div className={styles['minimap-pin']}>
                      <span className={styles['pin-dot']}>●</span>
                      <span className={styles['pin-label']}>{draft.title || 'Vị trí di sản'}</span>
                    </div>
                    <div className={styles['minimap-footer']}>
                      <span className={styles['field-hint']}>Sơ đồ minh họa</span>
                      <button
                        type="button"
                        className={`${styles['btn']} ${styles['btn-sm']}`}
                        onClick={() => {
                          if (draft.lat === null || draft.lng === null) {
                            updateField('lat', 16.4698);
                            updateField('lng', 107.5793);
                          }
                        }}
                      >
                        Chọn trên bản đồ
                      </button>
                    </div>
                  </div>
                  <div className={styles['field-hint']}>
                    Tọa độ điểm ghim: {draft.lat ?? '—'}, {draft.lng ?? '—'} · Zoom {draft.map_zoom}
                  </div>
                </>
              )}
              {mode === 'create' && (
                <div className={styles['field-hint']}>
                  Nhập tọa độ để hiển thị bản đồ và xem trước điểm ghim.
                </div>
              )}
            </section>

            <section className={styles['section-card']}>
              <h2 className={styles['section-title']}>
                {mode === 'create' ? 'Ngôn ngữ & xuất bản' : 'Thiết lập xuất bản'}
              </h2>
              <div className={styles['field-group']}>
                <span className={styles['field-label']}>Ngôn ngữ (Languages) *</span>
                <div className={styles['lang-chips']}>
                  <button
                    type="button"
                    className={`${styles['lang-chip']} ${
                      draft.languages.includes('vi') ? styles['lang-chip-active'] : ''
                    }`}
                    onClick={() => toggleLanguage('vi')}
                  >
                    {draft.languages.includes('vi') ? '✓ Tiếng Việt' : '○ Tiếng Việt'}
                  </button>
                  <button
                    type="button"
                    className={`${styles['lang-chip']} ${
                      draft.languages.includes('en') ? styles['lang-chip-active'] : ''
                    }`}
                    onClick={() => toggleLanguage('en')}
                  >
                    {draft.languages.includes('en') ? '✓ English' : '○ English'}
                  </button>
                </div>
              </div>

              <div className={styles['two-col-row']}>
                <div className={styles['field-group']}>
                  <label className={styles['field-label']} htmlFor="heritage-state">
                    Trạng thái (Publish State)
                  </label>
                  <select
                    id="heritage-state"
                    className={styles['select']}
                    value={draft.publish_state}
                    onChange={event => updateField('publish_state', event.target.value as PublishState)}
                  >
                    <option value="draft">Draft (Bản nháp)</option>
                    <option value="pending_review">Pending Review (Chờ duyệt)</option>
                    <option value="published" disabled={!validation.canPublish}>
                      Published (Đã xuất bản)
                    </option>
                  </select>
                </div>

                <div className={styles['field-group']}>
                  <label className={styles['field-label']} htmlFor="heritage-launch">
                    Ngày ra mắt (Launch Date) *
                  </label>
                  <input
                    id="heritage-launch"
                    type="date"
                    className={styles['input']}
                    value={draft.launch_date}
                    onChange={event => updateField('launch_date', event.target.value)}
                  />
                </div>
              </div>

              {!draft.launch_date && (
                <div className={styles['field-hint-warn']}>
                  ! Vui lòng chọn ngày ra mắt trước khi xuất bản.
                </div>
              )}

              {!validation.canPublish && (
                <div className={styles['publish-blocked']}>
                  Xuất bản đang tắt · Bạn vẫn có thể lưu bản nháp.
                </div>
              )}
            </section>

            {mode === 'create' && (
              <section className={styles['section-card']}>
                <h2 className={styles['section-title']}>Chuẩn bị ảnh bìa &amp; mô hình</h2>
                <p className={styles['section-desc']}>
                  Thêm tệp đầu tiên tại đây; các tài sản khác nằm trong tab Media &amp; 3D sau khi lưu.
                </p>
                <div className={styles['two-col-row']}>
                  {[mediaSlots[0], mediaSlots[7]].map(slot => (
                    <div key={slot.key} className={styles['dropzone']} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                      <div className={styles['asset-filename']}>
                        ↑ {slot.code === 'CardImage' ? 'Ảnh bìa (CardImage) *' : 'Ngoại thất (ExteriorGLB) *'}
                      </div>
                      <div className={styles['asset-meta']}>{slot.maxSizeLabel}</div>
                      {slot.filename && (
                        <div className={styles['field-hint-ok']}>✓ {slot.filename}</div>
                      )}
                      <input
                        ref={el => {
                          fileInputs.current[slot.key] = el;
                        }}
                        type="file"
                        accept={slot.accept}
                        className={styles['hidden-file-input']}
                        onChange={event => {
                          void handlePickFile(slot, event.target.files?.[0]);
                          event.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        className={`${styles['btn']} ${styles['btn-sm']}`}
                        onClick={() => fileInputs.current[slot.key]?.click()}
                      >
                        {slot.code === 'CardImage' ? 'Chọn ảnh' : 'Chọn mô hình'}
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      ) : (
        <div className={styles['editor-grid']}>
          <div className={styles['editor-col']}>
            {leftSlots.map(renderAssetCard)}
            <section className={styles['section-card']}>
              <h2 className={styles['section-title']}>Tư liệu rõ nguồn gốc, trải nghiệm nhẹ hơn</h2>
              <div className={styles['field-hint']}>
                <div>• Tất cả hình xem trước là minh họa từ mô hình di tích sẵn có.</div>
                <div>• Kiểm tra bản quyền và chú thích trước khi xuất bản.</div>
                <div>• Tối ưu ảnh WebP, mô hình Draco và texture KTX2 cho thiết bị di động.</div>
              </div>
            </section>
          </div>
          <div className={styles['editor-col']}>{rightSlots.map(renderAssetCard)}</div>
        </div>
      )}
    </div>
  );
}
