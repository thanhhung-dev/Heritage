'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  computeHeritageKpis,
  deleteHeritageItem,
  filterHeritages,
  formatShortDate,
  listHeritages,
  publishHeritageItem,
  REGIONS,
  saveHeritageItem,
  type DataSourceMode,
  type HeritageAdminItem,
  type PublishState,
} from './content-adapter';
import HeritageDeleteModal from './heritages/HeritageDeleteModal';
import HeritageEditorView from './heritages/HeritageEditorView';
import styles from './heritages/heritages.module.css';

function createEmptyHeritage(): HeritageAdminItem {
  return {
    id: 0,
    slug: '',
    title: '',
    tagline: '',
    headline: '',
    description: '',
    region: 'Miền Trung',
    lat: null,
    lng: null,
    map_zoom: 16,
    languages: ['vi'],
    publish_state: 'draft',
    launch_date: '',
    updated_at: new Date().toISOString(),
    scene_count: 0,
    exterior_status: 'missing',
    interior_status: 'missing',
    card_image_url: null,
    splash_image_url: null,
    hover_video_url: null,
    presented_by_logo_url: null,
    ambient_audio_url: null,
    alt_ambient_audio_url: null,
    transition_sfx_url: null,
    exterior_model_url: null,
    interior_model_url: null,
  };
}

export default function HeritagesPage() {
  const [items, setItems] = useState<HeritageAdminItem[]>([]);
  const [source, setSource] = useState<DataSourceMode>('mock');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'all' | PublishState>('all');
  const [search, setSearch] = useState('');
  const [regionFilter, setRegionFilter] = useState('all');
  const [modelFilter, setModelFilter] = useState<'all' | 'ready' | 'attention'>('all');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [editorState, setEditorState] = useState<{
    mode: 'create' | 'edit';
    item: HeritageAdminItem;
  } | null>(null);
  const [deleting, setDeleting] = useState<HeritageAdminItem | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    const result = await listHeritages();
    setItems(result.items);
    setSource(result.source);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const kpis = useMemo(() => computeHeritageKpis(items), [items]);
  const availableRegions = useMemo(
    () => Array.from(new Set([...items.map(i => i.region).filter(Boolean), ...REGIONS])),
    [items],
  );

  const statusCounts = useMemo(
    () => ({
      all: items.length,
      draft: items.filter(i => i.publish_state === 'draft').length,
      pending_review: items.filter(i => i.publish_state === 'pending_review').length,
      published: items.filter(i => i.publish_state === 'published').length,
    }),
    [items]
  );

  const filtered = useMemo(
    () =>
      filterHeritages(items, {
        status: statusFilter,
        search,
        region: regionFilter,
        model3d: modelFilter,
      }),
    [items, statusFilter, search, regionFilter, modelFilter]
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  function resetFilters() {
    setStatusFilter('all');
    setSearch('');
    setRegionFilter('all');
    setModelFilter('all');
    setPage(1);
  }

  async function handleSaveDraft(item: HeritageAdminItem) {
    setBusy(true);
    try {
      const payload = editorState?.mode === 'create' ? { ...item, id: undefined } : item;
      await saveHeritageItem(payload);
      await loadData();
      setEditorState(null);
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish(item: HeritageAdminItem) {
    setBusy(true);
    try {
      const saved = await saveHeritageItem(
        editorState?.mode === 'create' ? { ...item, id: undefined } : item
      );
      await publishHeritageItem(saved.item, 'published');
      await loadData();
      setEditorState(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteConfirm(item: HeritageAdminItem) {
    setBusy(true);
    try {
      await deleteHeritageItem(item);
      setDeleting(null);
      await loadData();
    } finally {
      setBusy(false);
    }
  }

  if (editorState) {
    return (
      <HeritageEditorView
        mode={editorState.mode}
        initial={editorState.item}
        busy={busy}
        onCancel={() => setEditorState(null)}
        onSaveDraft={handleSaveDraft}
        onPublish={handlePublish}
      />
    );
  }

  const startIdx = filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(safePage * pageSize, filtered.length);

  return (
    <div className={styles['page']}>
      <header className={styles['action-bar']}>
        <div>
          <div className={styles['eyebrow']}>HERITAGE LIBRARY</div>
          <h1 className={styles['title']}>Di sản Việt Nam</h1>
          <p className={styles['subtitle']}>
            Quản lý thông tin, phân cảnh và mô hình 3D của từng di sản.
          </p>
        </div>
        <div className={styles['bar-actions']}>
          <Link href="/admin/tours" className={styles['btn']}>
            Kịch bản Tour
          </Link>
          <Link href="/admin/heritages/files" className={styles['btn']}>
            Kho R2 3D &amp; Media
          </Link>
          <button
            type="button"
            className={`${styles['btn']} ${styles['btn-primary']}`}
            onClick={() => setEditorState({ mode: 'create', item: createEmptyHeritage() })}
          >
            + Create Heritage
          </button>
        </div>
      </header>

      <section className={styles['kpi-grid']} aria-label="Thống kê di sản">
        <div className={styles['kpi-card']}>
          <span className={styles['kpi-label']}>Tổng di sản</span>
          <span className={styles['kpi-value']}>{kpis.total}</span>
          <span className={styles['kpi-sub']}>
            {source === 'mock' ? 'Trong thư viện mẫu' : 'Trong cơ sở dữ liệu'}
          </span>
        </div>
        <div className={styles['kpi-card']}>
          <span className={styles['kpi-label']}>Đã xuất bản</span>
          <span className={styles['kpi-value']}>{kpis.published}</span>
          <span className={styles['kpi-sub']}>Sẵn sàng cho người xem</span>
        </div>
        <div className={styles['kpi-card']}>
          <span className={styles['kpi-label']}>Phân cảnh</span>
          <span className={styles['kpi-value']}>{kpis.totalScenes}</span>
          <span className={styles['kpi-sub']}>Trên toàn bộ di sản</span>
        </div>
        <div className={styles['kpi-card']}>
          <span className={styles['kpi-label']}>Mô hình cần xử lý</span>
          <span className={styles['kpi-value']}>{kpis.modelsNeedingAttention}</span>
          <span className={styles['kpi-sub']}>Thiếu hoặc cần kiểm tra 3D</span>
        </div>
      </section>

      <section className={styles['filter-card']} aria-label="Bộ lọc thư viện di sản">
        <div className={styles['status-pills']}>
          {(
            [
              ['all', 'All', statusCounts.all],
              ['draft', 'Draft', statusCounts.draft],
              ['pending_review', 'Pending Review', statusCounts.pending_review],
              ['published', 'Published', statusCounts.published],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              className={`${styles['status-pill']} ${
                statusFilter === key ? styles['status-pill-active'] : ''
              }`}
              onClick={() => {
                setStatusFilter(key);
                setPage(1);
              }}
            >
              <span>{label}</span>
              <span className={styles['pill-count']}>{count}</span>
            </button>
          ))}
        </div>

        <div className={styles['filter-caption']}>Tìm kiếm và lọc thư viện di sản</div>

        <div className={styles['filter-controls']}>
          <div className={styles['field-group']}>
            <label className={styles['field-label']} htmlFor="heritage-search">
              Tìm kiếm
            </label>
            <input
              id="heritage-search"
              type="search"
              className={styles['input']}
              placeholder="Tìm theo tiêu đề, slug hoặc vùng miền..."
              value={search}
              onChange={event => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className={styles['field-group']}>
            <label className={styles['field-label']} htmlFor="heritage-region-filter">
              Vùng miền
            </label>
            <select
              id="heritage-region-filter"
              className={styles['select']}
              value={regionFilter}
              onChange={event => {
                setRegionFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">Tất cả vùng miền</option>
              {availableRegions.map(r => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div className={styles['field-group']}>
            <label className={styles['field-label']} htmlFor="heritage-model-filter">
              Mô hình 3D
            </label>
            <select
              id="heritage-model-filter"
              className={styles['select']}
              value={modelFilter}
              onChange={event => {
                setModelFilter(event.target.value as 'all' | 'ready' | 'attention');
                setPage(1);
              }}
            >
              <option value="all">Tất cả mô hình</option>
              <option value="ready">Đủ Exterior &amp; Interior</option>
              <option value="attention">Thiếu / Cần kiểm tra</option>
            </select>
          </div>

          <div className={styles['view-toggle']} role="group" aria-label="Chế độ hiển thị">
            <button
              type="button"
              className={`${styles['view-btn']} ${viewMode === 'table' ? styles['view-btn-active'] : ''}`}
              onClick={() => setViewMode('table')}
            >
              Table
            </button>
            <button
              type="button"
              className={`${styles['view-btn']} ${viewMode === 'grid' ? styles['view-btn-active'] : ''}`}
              onClick={() => setViewMode('grid')}
            >
              Grid
            </button>
          </div>
        </div>
      </section>

      <section className={styles['list-card']}>
        <div className={styles['list-header']}>
          <div>
            <h2 className={styles['list-title']}>Danh sách di sản</h2>
            <p className={styles['list-note']}>
              {filtered.length === 0
                ? `0 kết quả phù hợp${source === 'mock' ? ' · Dữ liệu mẫu' : ''}`
                : source === 'mock'
                  ? 'Đang hiển thị dữ liệu mẫu FE để kiểm thử giao diện; kết nối BE/R2 qua content-adapter.ts.'
                  : `Đang đồng bộ trực tiếp với Backend API (${items.length} di sản).`}
            </p>
          </div>
          {source === 'mock' && <span className={styles['sample-badge']}>Dữ liệu mẫu</span>}
        </div>

        {loading ? (
          <div className={styles['empty-state']}>
            <p className={styles['empty-desc']}>Đang tải thư viện di sản…</p>
          </div>
        ) : visibleRows.length === 0 ? (
          <div className={styles['empty-state']}>
            <div className={styles['empty-marker']} aria-hidden="true">
              0
            </div>
            <h3 className={styles['empty-title']}>Không tìm thấy di sản</h3>
            <p className={styles['empty-desc']}>
              Không có kết quả cho “{search || 'bộ lọc hiện tại'}”. Thử từ khóa khác hoặc đặt lại bộ lọc để xem toàn bộ {items.length} di sản.
            </p>
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-primary']}`}
              onClick={resetFilters}
            >
              Đặt lại tìm kiếm &amp; bộ lọc
            </button>
            <span className={styles['empty-hint']}>Tìm theo tiêu đề, slug hoặc vùng miền.</span>
          </div>
        ) : viewMode === 'table' ? (
          <div className={styles['table-scroll']}>
            <table className={styles['table']}>
              <thead>
                <tr>
                  <th>Di sản / Slug</th>
                  <th>Vùng miền</th>
                  <th>Phân cảnh</th>
                  <th>Mô hình 3D</th>
                  <th>Trạng thái</th>
                  <th>Cập nhật</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map(row => (
                  <tr key={row.id}>
                    <td>
                      <div className={styles['heritage-cell']}>
                        <div className={styles['thumb']}>
                          {row.card_image_url?.startsWith('http') ? (
                            <img src={row.card_image_url} alt={row.title} />
                          ) : (
                            <span>3D</span>
                          )}
                        </div>
                        <div>
                          <div className={styles['heritage-name']}>{row.title}</div>
                          <div className={styles['heritage-slug']}>{row.slug}</div>
                        </div>
                      </div>
                    </td>
                    <td>{row.region || '—'}</td>
                    <td>{row.scene_count} scenes</td>
                    <td>
                      <div className={styles['model-lines']}>
                        <span
                          className={
                            row.exterior_status === 'ready'
                              ? styles['model-ok']
                              : row.exterior_status === 'review'
                                ? styles['model-warn']
                                : styles['model-missing']
                          }
                        >
                          {row.exterior_status === 'ready'
                            ? 'Exterior ✓'
                            : row.exterior_status === 'review'
                              ? 'Exterior Review'
                              : 'Exterior Missing'}
                        </span>
                        <span
                          className={
                            row.interior_status === 'ready'
                              ? styles['model-ok']
                              : styles['model-missing']
                          }
                        >
                          {row.interior_status === 'ready' ? 'Interior ✓ · GLB' : 'Interior Missing'}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span
                        className={`${styles['badge']} ${
                          row.publish_state === 'published'
                            ? styles['badge-published']
                            : row.publish_state === 'pending_review'
                              ? styles['badge-review']
                              : styles['badge-draft']
                        }`}
                      >
                        {row.publish_state === 'published'
                          ? 'Published'
                          : row.publish_state === 'pending_review'
                            ? 'Pending Review'
                            : 'Draft'}
                      </span>
                    </td>
                    <td>{formatShortDate(row.updated_at)}</td>
                    <td>
                      <div className={styles['row-actions']}>
                        <button
                          type="button"
                          className={`${styles['btn']} ${styles['btn-sm']}`}
                          onClick={() => setEditorState({ mode: 'edit', item: row })}
                        >
                          Edit Info
                        </button>
                        <Link
                          href={`/admin/tours?heritage=${row.id}`}
                          className={`${styles['btn']} ${styles['btn-sm']}`}
                        >
                          Open Tour Workspace
                        </Link>
                        <Link
                          href={`/admin/studio/${row.id * 100 + 1}?tab=preview`}
                          className={`${styles['btn']} ${styles['btn-sm']}`}
                        >
                          Preview
                        </Link>
                        <button
                          type="button"
                          className={styles['btn-link-danger']}
                          onClick={() => setDeleting(row)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className={styles['card-grid']}>
            {visibleRows.map(row => (
              <article key={row.id} className={styles['heritage-card']}>
                <div className={styles['card-cover']}>
                  <span className={styles['sample-badge']}>{row.region}</span>
                  <span
                    className={`${styles['badge']} ${
                      row.publish_state === 'published'
                        ? styles['badge-published']
                        : row.publish_state === 'pending_review'
                          ? styles['badge-review']
                          : styles['badge-draft']
                    }`}
                  >
                    {row.publish_state === 'published'
                      ? 'Published'
                      : row.publish_state === 'pending_review'
                        ? 'Pending Review'
                        : 'Draft'}
                  </span>
                </div>
                <div className={styles['card-body']}>
                  <div>
                    <div className={styles['heritage-name']}>{row.title}</div>
                    <div className={styles['heritage-slug']}>{row.slug}</div>
                  </div>
                  <div className={styles['card-meta-row']}>
                    <span>{row.scene_count} scenes</span>
                    <span>Cập nhật {formatShortDate(row.updated_at)}</span>
                  </div>
                </div>
                <div className={styles['card-footer']}>
                  <button
                    type="button"
                    className={`${styles['btn']} ${styles['btn-sm']}`}
                    onClick={() => setEditorState({ mode: 'edit', item: row })}
                  >
                    Edit Info
                  </button>
                  <Link
                    href={`/admin/tours?heritage=${row.id}`}
                    className={`${styles['btn']} ${styles['btn-sm']}`}
                  >
                    Tour Workspace
                  </Link>
                  <button
                    type="button"
                    className={styles['btn-link-danger']}
                    onClick={() => setDeleting(row)}
                  >
                    Delete
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        {filtered.length > 0 && (
          <div className={styles['pagination']}>
            <span className={styles['pagination-info']}>
              Hiển thị {startIdx}–{endIdx} / {filtered.length} di sản
            </span>
            <div className={styles['pagination-controls']}>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-sm']}`}
                disabled={safePage <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
              >
                ‹ Trước
              </button>
              <button type="button" className={`${styles['btn']} ${styles['btn-sm']} ${styles['btn-primary']}`}>
                {safePage}
              </button>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-sm']}`}
                disabled={safePage >= totalPages}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              >
                Sau ›
              </button>
              <span className={styles['sample-badge']}>{pageSize} / trang</span>
            </div>
          </div>
        )}
      </section>

      <div className={styles['footer-note']}>
        Tài sản minh họa dùng chung · Kết nối API thực tế qua <code>features/admin/content-adapter.ts</code>.
      </div>

      <HeritageDeleteModal
        heritage={deleting}
        source={source}
        busy={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={item => void handleDeleteConfirm(item)}
      />
    </div>
  );
}
