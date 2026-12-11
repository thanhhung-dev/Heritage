import type { AuditRecord, JobRecord, Page, ReviewRecord, RoleRecord } from '../types';

export interface DashboardSummary {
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

export interface ReviewDecisionPayload {
  status: 'approved' | 'changes_requested';
  note: string;
  expected_revision: number;
}

export interface ReviewSubmitPayload {
  document_id: string;
  expected_revision: number;
  note?: string;
}

export interface RoleGrantsUpdatePayload {
  permissions: string[];
}

export interface AuditLogPage {
  items: AuditRecord[];
  next_before_id: string | null;
}

export interface AuditLogFilters {
  limit?: number;
  before_id?: string;
  actor?: string;
  action?: string;
  result?: string;
  q?: string;
}

export type { AuditRecord, JobRecord, Page, ReviewRecord, RoleRecord };
