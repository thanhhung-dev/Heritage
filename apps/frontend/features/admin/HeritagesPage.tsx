"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Button,
  Empty,
  Input,
  Pagination,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  type TableColumnsType,
} from "antd";
import {
  computeHeritageKpis,
  deleteHeritageItem,
  filterHeritages,
  formatShortDate,
  listHeritages,
  publishHeritageItem,
  saveHeritageItem,
  type DataSourceMode,
  type HeritageAdminItem,
  type PublishState,
} from "@/features/admin/content-adapter";
import HeritageDeleteModal from "@/features/admin/heritages/HeritageDeleteModal";
import HeritageEditorView from "@/features/admin/heritages/HeritageEditorView";
import styles from "@/features/admin/heritages/heritages.module.css";

const { Text } = Typography;

const PUBLISH_TAG: Record<PublishState, { label: string; color: string }> = {
  published: { label: "Published", color: "success" },
  pending_review: { label: "Pending Review", color: "warning" },
  draft: { label: "Draft", color: "default" },
};

function createEmptyHeritage(): HeritageAdminItem {
  return {
    id: 0,
    slug: "",
    title: "",
    tagline: "",
    headline: "",
    description: "",
    region: "Miền Trung", // data value, kept as-is so it matches existing records
    lat: null,
    lng: null,
    map_zoom: 16,
    languages: ["vi"],
    publish_state: "draft",
    launch_date: "",
    updated_at: new Date().toISOString(),
    scene_count: 0,
    exterior_status: "missing",
    interior_status: "missing",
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
  const router = useRouter();

  const [items, setItems] = useState<HeritageAdminItem[]>([]);
  const [source, setSource] = useState<DataSourceMode>("mock");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [statusFilter, setStatusFilter] = useState<"all" | PublishState>("all");
  const [search, setSearch] = useState("");
  const [regionFilter, setRegionFilter] = useState("all");
  const [modelFilter, setModelFilter] = useState<"all" | "ready" | "attention">(
    "all",
  );
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [editorState, setEditorState] = useState<{
    mode: "create" | "edit";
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
    () => Array.from(new Set(items.map((i) => i.region).filter(Boolean))),
    [items],
  );

  const statusCounts = useMemo(
    () => ({
      all: items.length,
      draft: items.filter((i) => i.publish_state === "draft").length,
      pending_review: items.filter((i) => i.publish_state === "pending_review")
        .length,
      published: items.filter((i) => i.publish_state === "published").length,
    }),
    [items],
  );

  const filtered = useMemo(
    () =>
      filterHeritages(items, {
        status: statusFilter,
        search,
        region: regionFilter,
        model3d: modelFilter,
      }),
    [items, statusFilter, search, regionFilter, modelFilter],
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleRows = filtered.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize,
  );

  function resetFilters() {
    setStatusFilter("all");
    setSearch("");
    setRegionFilter("all");
    setModelFilter("all");
    setPage(1);
  }

  async function handleSaveDraft(item: HeritageAdminItem) {
    setBusy(true);
    try {
      const payload =
        editorState?.mode === "create" ? { ...item, id: undefined } : item;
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
        editorState?.mode === "create" ? { ...item, id: undefined } : item,
      );
      await publishHeritageItem(saved.item, "published");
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

  const columns: TableColumnsType<HeritageAdminItem> = [
    {
      title: "Heritage / Slug",
      key: "heritage",
      width: 280,
      render: (_, row) => (
        <div className={styles["heritage-cell"]}>
          <div className={styles["thumb"]}>
            {row.card_image_url?.startsWith("http") ? (
              <img src={row.card_image_url} alt={row.title} />
            ) : (
              <span>3D</span>
            )}
          </div>
          <div>
            <div className={styles["heritage-name"]}>{row.title}</div>
            <div className={styles["heritage-slug"]}>{row.slug}</div>
          </div>
        </div>
      ),
    },
    {
      title: "Region",
      dataIndex: "region",
      key: "region",
      render: (region: string) => region || "—",
    },
    {
      title: "Scenes",
      dataIndex: "scene_count",
      key: "scene_count",
      render: (n: number) => `${n} scenes`,
    },
    {
      title: "3D Model",
      key: "models",
      render: (_, row) => (
        <div className={styles["model-lines"]}>
          <Text
            type={
              row.exterior_status === "ready"
                ? "success"
                : row.exterior_status === "review"
                  ? "warning"
                  : "danger"
            }
          >
            {row.exterior_status === "ready"
              ? "Exterior ✓"
              : row.exterior_status === "review"
                ? "Exterior Review"
                : "Exterior Missing"}
          </Text>
          <Text type={row.interior_status === "ready" ? "success" : "danger"}>
            {row.interior_status === "ready"
              ? "Interior ✓ · GLB"
              : "Interior Missing"}
          </Text>
        </div>
      ),
    },
    {
      title: "Status",
      dataIndex: "publish_state",
      key: "publish_state",
      render: (state: PublishState) => (
        <Tag color={PUBLISH_TAG[state].color} bordered={false}>
          {PUBLISH_TAG[state].label}
        </Tag>
      ),
    },
    {
      title: "Updated",
      dataIndex: "updated_at",
      key: "updated_at",
      render: (value: string) => formatShortDate(value),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, row) => (
        <Space size={6} wrap>
          <Button
            size="small"
            onClick={() => setEditorState({ mode: "edit", item: row })}
          >
            Edit Info
          </Button>
          <Button
            size="small"
            onClick={() => router.push(`/admin/tours?heritage=${row.id}`)}
          >
            Open Tour Workspace
          </Button>
          <Button
            size="small"
            onClick={() =>
              router.push(`/admin/studio/${row.id * 100 + 1}?tab=preview`)
            }
          >
            Preview
          </Button>
          <Button
            size="small"
            type="link"
            danger
            onClick={() => setDeleting(row)}
          >
            Delete
          </Button>
        </Space>
      ),
    },
  ];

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

  const emptyNode = (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={
        <>
          <div className={styles["empty-title"]}>No heritages found</div>
          <p className={styles["empty-desc"]}>
            No results for “{search || "the current filters"}”. Try another
            keyword or reset the filters to see all {items.length} heritages.
          </p>
        </>
      }
    >
      <Button type="primary" onClick={resetFilters}>
        Reset search &amp; filters
      </Button>
    </Empty>
  );

  return (
    <div className={styles["page"]}>
      <header className={styles["action-bar"]}>
        <div>
          <div className={styles["eyebrow"]}>HERITAGE LIBRARY</div>
          <h1 className={styles["title"]}>Vietnam Heritage</h1>
          <p className={styles["subtitle"]}>
            Manage information, scenes, and 3D models for each heritage site.
          </p>
        </div>
        <Space wrap>
          <Link href="/admin/tours">
            <Button>Tour Scripts</Button>
          </Link>
          <Link href="/admin/heritages/files">
            <Button>R2 3D &amp; Media Storage</Button>
          </Link>
          <Button
            type="primary"
            onClick={() =>
              setEditorState({ mode: "create", item: createEmptyHeritage() })
            }
          >
            + Create Heritage
          </Button>
        </Space>
      </header>

      <section className={styles["kpi-grid"]} aria-label="Heritage statistics">
        <div className={styles["kpi-card"]}>
          <span className={styles["kpi-label"]}>Total heritages</span>
          <span className={styles["kpi-value"]}>{kpis.total}</span>
          <span className={styles["kpi-sub"]}>
            {source === "mock" ? "In sample library" : "In database"}
          </span>
        </div>
        <div className={styles["kpi-card"]}>
          <span className={styles["kpi-label"]}>Published</span>
          <span className={styles["kpi-value"]}>{kpis.published}</span>
          <span className={styles["kpi-sub"]}>Ready for viewers</span>
        </div>
        <div className={styles["kpi-card"]}>
          <span className={styles["kpi-label"]}>Scenes</span>
          <span className={styles["kpi-value"]}>{kpis.totalScenes}</span>
          <span className={styles["kpi-sub"]}>Across all heritages</span>
        </div>
        <div className={styles["kpi-card"]}>
          <span className={styles["kpi-label"]}>Models needing attention</span>
          <span className={styles["kpi-value"]}>
            {kpis.modelsNeedingAttention}
          </span>
          <span className={styles["kpi-sub"]}>Missing or 3D needs review</span>
        </div>
      </section>

      <section
        className={styles["filter-card"]}
        aria-label="Heritage library filters"
      >
        <Segmented<"all" | PublishState>
          value={statusFilter}
          onChange={(value) => {
            setStatusFilter(value);
            setPage(1);
          }}
          options={[
            { value: "all", label: `All (${statusCounts.all})` },
            { value: "draft", label: `Draft (${statusCounts.draft})` },
            {
              value: "pending_review",
              label: `Pending Review (${statusCounts.pending_review})`,
            },
            {
              value: "published",
              label: `Published (${statusCounts.published})`,
            },
          ]}
        />

        <div className={styles["filter-caption"]}>
          Search and filter the heritage library
        </div>

        <div className={styles["filter-controls"]}>
          <div className={styles["field-group"]}>
            <label className={styles["field-label"]} htmlFor="heritage-search">
              Search
            </label>
            <Input.Search
              id="heritage-search"
              allowClear
              placeholder="Search by title, slug, or region..."
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className={styles["field-group"]}>
            <label className={styles["field-label"]}>City</label>
            <Select
              value={regionFilter}
              onChange={(value) => {
                setRegionFilter(value);
                setPage(1);
              }}
              options={[
                { value: "all", label: "All cities" },
                ...availableRegions.map((r) => ({ value: r, label: r })),
              ]}
            />
          </div>

          <div className={styles["field-group"]}>
            <label className={styles["field-label"]}>3D Model</label>
            <Select
              value={modelFilter}
              onChange={(value) => {
                setModelFilter(value);
                setPage(1);
              }}
              options={[
                { value: "all", label: "All models" },
                { value: "ready", label: "Exterior & Interior complete" },
                { value: "attention", label: "Missing / Needs review" },
              ]}
            />
          </div>

          <Segmented<"table" | "grid">
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: "table", label: "Table" },
              { value: "grid", label: "Grid" },
            ]}
          />
        </div>
      </section>

      <section className={styles["list-card"]}>
        <div className={styles["list-header"]}>
          <div>
            <h2 className={styles["list-title"]}>Heritage list</h2>
            <p className={styles["list-note"]}>
              {filtered.length === 0
                ? `0 matching results${source === "mock" ? " · Sample data" : ""}`
                : source === "mock"
                  ? "Showing FE sample data for UI testing; connect BE/R2 via content-adapter.ts."
                  : `Syncing live with Backend API (${items.length} heritages).`}
            </p>
          </div>
          {source === "mock" && <Tag>Sample data</Tag>}
        </div>

        {viewMode === "table" ? (
          <Table<HeritageAdminItem>
            rowKey="id"
            columns={columns}
            dataSource={visibleRows}
            loading={loading}
            pagination={false}
            scroll={{ x: 980 }}
            locale={{ emptyText: loading ? " " : emptyNode }}
          />
        ) : loading ? (
          <div className={styles["empty-state"]}>
            <Spin />
          </div>
        ) : visibleRows.length === 0 ? (
          <div className={styles["empty-state"]}>{emptyNode}</div>
        ) : (
          <div className={styles["card-grid"]}>
            {visibleRows.map((row) => (
              <article key={row.id} className={styles["heritage-card"]}>
                <div className={styles["card-cover"]}>
                  <Tag>{row.region}</Tag>
                  <Tag
                    color={PUBLISH_TAG[row.publish_state].color}
                    bordered={false}
                  >
                    {PUBLISH_TAG[row.publish_state].label}
                  </Tag>
                </div>
                <div className={styles["card-body"]}>
                  <div>
                    <div className={styles["heritage-name"]}>{row.title}</div>
                    <div className={styles["heritage-slug"]}>{row.slug}</div>
                  </div>
                  <div className={styles["card-meta-row"]}>
                    <span>{row.scene_count} scenes</span>
                    <span>Updated {formatShortDate(row.updated_at)}</span>
                  </div>
                </div>
                <div className={styles["card-footer"]}>
                  <Button
                    size="small"
                    onClick={() => setEditorState({ mode: "edit", item: row })}
                  >
                    Edit Info
                  </Button>
                  <Button
                    size="small"
                    onClick={() =>
                      router.push(`/admin/tours?heritage=${row.id}`)
                    }
                  >
                    Tour Workspace
                  </Button>
                  <Button
                    size="small"
                    type="link"
                    danger
                    onClick={() => setDeleting(row)}
                  >
                    Delete
                  </Button>
                </div>
              </article>
            ))}
          </div>
        )}

        {filtered.length > 0 && (
          <div className={styles["pagination"]}>
            <Pagination
              current={safePage}
              pageSize={pageSize}
              total={filtered.length}
              showSizeChanger={false}
              onChange={setPage}
              showTotal={(total, [start, end]) =>
                `Showing ${start}–${end} of ${total} heritages`
              }
            />
          </div>
        )}
      </section>

      <div className={styles["footer-note"]}>
        Shared illustrative assets · Connect the real API via{" "}
        <code>features/admin/content-adapter.ts</code>.
      </div>

      <HeritageDeleteModal
        heritage={deleting}
        source={source}
        busy={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={(item) => void handleDeleteConfirm(item)}
      />
    </div>
  );
}
