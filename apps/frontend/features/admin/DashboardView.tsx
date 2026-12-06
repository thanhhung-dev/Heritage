"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import {
  Alert,
  Button,
  Progress,
  Table,
  Tag,
  Tooltip,
  Typography,
  type TableColumnsType,
} from "antd";
import type {
  AuditRecord,
  JobRecord,
  ReviewRecord,
} from "@/features/admin/types";
import { AdminIcon, type AdminIconName } from "@/features/admin/AdminIcon";
import styles from "@/features/admin/dashboard.module.css";

const { Text } = Typography;

export interface Dashboard {
  total_documents: number;
  storage_bytes: number;
  document_states: Record<string, number>;
  documents_by_region: { region: string; count: number }[];
  pending_review: number | null;
  ingestion_states: Record<string, number>;
  recent_activity: AuditRecord[];
  evaluation_available: boolean;
  ingestion_available?: boolean;
  audit_available?: boolean;
  total_heritages?: number;
  published_heritages?: number;
  rag_pipelines_count?: number;
}

interface Rows<T> {
  data: T[] | null;
  loading?: boolean;
  error?: Error | null;
  reload?: () => void;
}

interface PanelRow {
  key: string;
  first: ReactNode;
  details: ReactNode;
}

const UNAVAILABLE_TITLE =
  "This action is not available for your current account and server.";

function Action({
  href,
  enabled,
  primary,
  children,
}: {
  href: string;
  enabled: boolean;
  primary?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const type = primary ? "primary" : "default";

  if (!enabled) {
    return (
      <Tooltip title={UNAVAILABLE_TITLE}>
        <Button type={type} disabled>
          {children}
        </Button>
      </Tooltip>
    );
  }
  return (
    <Button type={type} onClick={() => router.push(href)}>
      {children}
    </Button>
  );
}

function Panel({
  title,
  description,
  href,
  enabled,
  action = "View all",
  firstColumn = "Status",
  rows,
  empty,
  state,
}: {
  title: string;
  description: string;
  href: string;
  enabled: boolean;
  action?: string;
  firstColumn?: string;
  rows: PanelRow[];
  empty: string;
  state?: { loading?: boolean; error?: Error | null; reload?: () => void };
}) {
  const columns: TableColumnsType<PanelRow> = [
    { title: firstColumn, dataIndex: "first", key: "first", width: 160 },
    { title: "Details", dataIndex: "details", key: "details" },
  ];

  const emptyNode = state?.error ? (
    <div>
      <Text type="danger" role="alert">
        Unable to load {title.toLowerCase()}.
      </Text>
      <br />
      <Button size="small" onClick={state.reload} style={{ marginTop: 8 }}>
        Retry
      </Button>
    </div>
  ) : (
    empty
  );

  return (
    <section className={styles["panel"]} aria-label={title}>
      <header className={styles["panel-header"]}>
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        <Action href={href} enabled={enabled}>
          {action}
          <AdminIcon name="arrow" size={14} />
        </Action>
      </header>
      <Table<PanelRow>
        aria-label={title}
        size="small"
        rowKey="key"
        columns={columns}
        dataSource={state?.error ? [] : rows}
        loading={state?.loading}
        pagination={false}
        locale={{ emptyText: emptyNode }}
      />
    </section>
  );
}

export function DashboardView({
  data = null,
  loading = false,
  error,
  onRetry,
  can,
  reviews,
  jobs,
  preview = false,
}: {
  data?: Dashboard | null;
  loading?: boolean;
  error?: Error | null;
  onRetry?: () => void;
  can: (...required: string[]) => boolean;
  reviews?: Rows<ReviewRecord>;
  jobs?: Rows<JobRecord>;
  preview?: boolean;
}) {
  const reviewCount = data?.pending_review;
  const ingestionOk = !!data && data.ingestion_available !== false;
  const jobCount = ingestionOk
    ? Object.values(data.ingestion_states).reduce(
        (sum, count) => sum + count,
        0,
      )
    : null;
  const failedCount = ingestionOk ? (data.ingestion_states.failed ?? 0) : null;
  const activityUnavailable =
    !!data && (data.audit_available === false || !can("audit.read"));
  const activity = !activityUnavailable ? (data?.recent_activity ?? []) : [];
  const reviewUnavailable =
    !!data && (reviewCount == null || !can("review.read"));
  const jobsUnavailable =
    !!data && (data.ingestion_available === false || !can("ingestion.read"));

  const metrics = [
    {
      title: "Total documents",
      icon: "document",
      tone: "blue",
      value: data?.total_documents,
      note: data
        ? `${data.document_states.indexed ?? 0} indexed${
            data.total_heritages != null
              ? ` · ${data.total_heritages} heritage tours`
              : ""
          }`
        : "No document data connected",
    },
    {
      title: "R2 storage",
      icon: "storage",
      tone: "purple",
      value:
        data && data.storage_bytes > 0
          ? `${(data.storage_bytes / 1024 ** 2).toLocaleString("en-US", { maximumFractionDigits: 1 })} MiB`
          : data
            ? "0 MiB"
            : null,
      note: data
        ? data.published_heritages != null
          ? `${data.published_heritages} published tours on R2`
          : "Managed document storage"
        : "No storage data available",
    },
    {
      title: "Pending review",
      icon: "review",
      tone: "orange",
      value: can("review.read") ? reviewCount : null,
      note:
        reviewUnavailable || !reviewCount
          ? "No drafts or documents awaiting review."
          : "Documents awaiting a decision",
    },
    {
      title: "Ingestion jobs",
      icon: "ingestion",
      tone: "green",
      value: can("ingestion.read") ? jobCount : null,
      note:
        data?.ingestion_available === false
          ? "No running or failed jobs."
          : jobCount
            ? `${data?.ingestion_states.running ?? 0} running · ${failedCount} failed`
            : data?.rag_pipelines_count
              ? `${data.rag_pipelines_count} active RAG pipelines`
              : "No running or failed jobs.",
    },
  ];

  const reviewRows: PanelRow[] = reviews?.data?.length
    ? reviews.data.slice(0, 5).map((row) => ({
        key: String(row.id),
        first: <Tag color="warning">{row.status.replaceAll("_", " ")}</Tag>,
        details: (
          <div className={styles["details"]}>
            <Link href="/admin/review-queue">{row.title}</Link>
            <small>Revision {row.document_revision}</small>
          </div>
        ),
      }))
    : reviewCount && !reviews?.data
      ? [
          {
            key: "pending",
            first: "Pending",
            details: `${reviewCount} documents awaiting review.`,
          },
        ]
      : [];

  const jobRows: PanelRow[] = jobs?.data?.length
    ? jobs.data.slice(0, 5).map((row) => ({
        key: String(row.id),
        first: <Tag color="error">{row.state}</Tag>,
        details: (
          <div className={styles["details"]}>
            <Link href="/admin/ingestion">{row.document_id}</Link>
            <small>{row.error || row.stage}</small>
          </div>
        ),
      }))
    : failedCount && !jobs?.data
      ? [
          {
            key: "failed",
            first: "Failed",
            details: `${failedCount} jobs require attention.`,
          },
        ]
      : [];

  const activityRows: PanelRow[] = activity.slice(0, 5).map((row) => ({
    key: String(row.id),
    first: row.action,
    details: (
      <div className={styles["details"]}>
        <span>
          {row.resource_type}
          {row.resource_id ? ` · ${row.resource_id}` : ""} · {row.result}
        </span>
        <small>{new Date(row.created_at).toLocaleString()}</small>
      </div>
    ),
  }));

  return (
    <section
      className={styles["dashboard"]}
      aria-label="Admin Dashboard"
      aria-busy={loading}
    >
      <header className={styles["header"]}>
        <div>
          <span className={styles["eyebrow"]}>WORKSPACE OVERVIEW</span>
          <h1>Dashboard</h1>
          <p>
            Monitor documents, review status, and ingestion jobs that need
            attention.
          </p>
        </div>
        <div className={styles["actions"]}>
          <Action href="/admin/heritages" enabled={can("heritage.read")}>
            <AdminIcon name="heritage" size={16} />
            Heritage Tours
          </Action>
          <Action
            href="/admin/documents/upload"
            enabled={can(
              "knowledge.read",
              "storage.read",
              "knowledge.upload",
              "storage.upload",
            )}
            primary
          >
            <AdminIcon name="upload" size={16} />
            Upload documents
          </Action>
          <Action
            href="/admin/documents"
            enabled={can("knowledge.read", "storage.read")}
          >
            View all
          </Action>
        </div>
      </header>

      {preview && (
        <Alert
          type="warning"
          showIcon
          message={
            <>
              <strong>Preview workspace</strong> · Illustrative data while the
              dashboard service is unavailable.
            </>
          }
          action={
            <Button
              size="small"
              onClick={onRetry}
              icon={<AdminIcon name="refresh" size={13} />}
              iconPosition="end"
            >
              Reconnect
            </Button>
          }
        />
      )}

      {error && (
        <Alert
          type="error"
          showIcon
          message={`Unable to load dashboard data. ${error.message}`}
          action={
            <Button size="small" onClick={onRetry}>
              Retry
            </Button>
          }
        />
      )}

      {loading && (
        <span className={styles["sr-only"]} role="status">
          Loading dashboard data…
        </span>
      )}

      <div className={styles["body"]}>
        <div className={styles["summary"]}>
          {metrics.map((metric) => (
            <section
              key={metric.title}
              className={styles["metric"]}
              data-tone={metric.tone}
              aria-label={metric.title}
            >
              <div className={styles["metric-header"]}>
                <h2>{metric.title}</h2>
                <span className={styles["metric-icon"]}>
                  <AdminIcon name={metric.icon as AdminIconName} size={20} />
                </span>
              </div>
              <strong className={styles["value"]}>{metric.value ?? "—"}</strong>
              <p>{metric.note}</p>
            </section>
          ))}
        </div>

        {data && (
          <div className={styles["insights"]}>
            <section className={styles["panel"]} aria-label="Library by region">
              <header className={styles["panel-header"]}>
                <div>
                  <h2>Library by region</h2>
                  <p>Coverage across your document collection</p>
                </div>
                <span className={styles["section-icon"]}>
                  <AdminIcon name="globe" size={18} />
                </span>
              </header>
              <div className={styles["region-list"]}>
                {data.documents_by_region.length ? (
                  data.documents_by_region.map((region) => {
                    const max = Math.max(data.total_documents, region.count, 1);
                    return (
                      <div className={styles["region"]} key={region.region}>
                        <div>
                          <span>{region.region || "Unassigned"}</span>
                          <strong>
                            {region.count}
                            <small> documents</small>
                          </strong>
                        </div>
                        <Progress
                          percent={(region.count / max) * 100}
                          showInfo={false}
                          size="small"
                          aria-label={`${region.region || "Unassigned"} documents`}
                        />
                      </div>
                    );
                  })
                ) : (
                  <p className={styles["muted"]}>
                    No regional coverage recorded yet.
                  </p>
                )}
              </div>
            </section>

            <section
              className={styles["panel"]}
              aria-label="Processing overview"
            >
              <header className={styles["panel-header"]}>
                <div>
                  <h2>Processing overview</h2>
                  <p>From upload to searchable knowledge</p>
                </div>
                <span className={styles["section-icon"]}>
                  <AdminIcon name="ingestion" size={18} />
                </span>
              </header>
              <div className={styles["pipeline"]}>
                {[
                  { state: "uploaded", label: "Uploaded", icon: "upload" },
                  {
                    state: "processing",
                    label: "Processing",
                    icon: "ingestion",
                  },
                  { state: "indexed", label: "Indexed", icon: "check" },
                ].map((stage) => (
                  <div className={styles["pipeline-stage"]} key={stage.state}>
                    <span
                      className={styles["stage-icon"]}
                      data-state={stage.state}
                    >
                      <AdminIcon name={stage.icon as AdminIconName} size={18} />
                    </span>
                    <strong>{data.document_states[stage.state] ?? 0}</strong>
                    <span>{stage.label}</span>
                  </div>
                ))}
              </div>
              <p className={styles["pipeline-note"]}>
                Counts reflect the current document state.
              </p>
            </section>
          </div>
        )}

        <div className={styles["attention"]}>
          <Panel
            title="Pending review"
            description={
              reviewUnavailable
                ? "Review data is unavailable."
                : reviewCount
                  ? `${reviewCount} documents awaiting review.`
                  : "No documents awaiting review."
            }
            href="/admin/review-queue"
            enabled={can("review.read")}
            empty={
              reviewUnavailable
                ? "Review data is unavailable."
                : "No documents awaiting review."
            }
            state={reviews}
            rows={reviewRows}
          />
          <Panel
            title="Failed jobs"
            description={
              jobsUnavailable
                ? "Ingestion data is unavailable."
                : failedCount
                  ? `${failedCount} jobs require attention.`
                  : "No jobs require attention."
            }
            href="/admin/ingestion"
            enabled={can("ingestion.read")}
            empty={
              jobsUnavailable
                ? "Ingestion data is unavailable."
                : "No jobs require attention."
            }
            state={jobs}
            rows={jobRows}
          />
        </div>

        <Panel
          title="Recent activity"
          firstColumn="Activity"
          description={
            activityUnavailable
              ? "Activity data is unavailable."
              : activity.length
                ? "Latest changes in your workspace."
                : "No activity recorded."
          }
          href="/admin/audit-log"
          enabled={can("audit.read")}
          action="View activity log"
          empty={
            activityUnavailable
              ? "Activity data is unavailable."
              : "No activity recorded."
          }
          rows={activityRows}
        />
      </div>
    </section>
  );
}
