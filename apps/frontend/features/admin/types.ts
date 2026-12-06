export interface Page<T> { items: T[]; next_cursor: string | null }
export interface DocumentRecord {
  id: string; title: string; region: string | null; source_type: string | null; source_url: string | null;
  bucket: string; object_key: string; filename: string; content_type: string; size_bytes: number;
  etag: string; revision: number; status: 'uploaded' | 'processing' | 'indexed' | 'failed';
  created_at: string; updated_at: string;
  review_status?: string | null;
}
export interface StorageEntry { kind: 'file' | 'folder'; key: string; name: string; size_bytes?: number; updated_at?: string }
export interface StoragePage { prefix: string; entries: StorageEntry[]; next_cursor: string | null }
export interface RoleRecord { id: number; name: string; permissions: string[]; configured: boolean }
export interface MemberRecord { id: number; email: string; username: string; is_active: boolean; role_id: number | null;
  role: string; updated_at: string | null; locked_until: string | null }
export interface ReviewRecord { id: string; document_id: string; document_revision: number; status: string;
  note: string; submitted_by: number; decided_by: number | null; created_at: string; updated_at: string; title: string;
  filename?: string; region?: string | null; source_type?: string | null; source_url?: string | null;
  object_key?: string; size_bytes?: number; submitted_by_name?: string | null }
export interface JobRecord { id: string; document_id: string; document_revision: number; state: string; stage: string;
  progress: number; attempts: number; error: string | null; cancel_requested: boolean; created_at: string; updated_at: string }
export interface AuditRecord { id: string; action: string; resource_type: string; resource_id: string | null;
  actor_account_id: number | null; result: string; request_id: string | null; created_at: string; metadata: Record<string, unknown> }
export interface HeritageRecord { id: number; slug: string; title: string; tagline: string | null; description: string | null;
  region: string | null; lat: number | null; lng: number | null; publish_state: string; updated_at: string;
  card_image_url: string | null; splash_image_url: string | null; exterior_model_url: string | null;
  interior_model_url: string | null; ambient_audio_url: string | null }
export interface SceneRecord { id: number; heritage_id: number; sequence: number; title: string; description: string | null;
  camera_path_url: string | null; instant_move: boolean; signature: string }
