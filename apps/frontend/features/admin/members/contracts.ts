import type { MemberRecord } from '../types';

export interface LibraryScope { bucket: string; prefix: string; label: string }
export interface Member extends MemberRecord {
  full_name: string | null;
  last_active_at: string | null;
  library_scopes: LibraryScope[];
  setup_required: boolean;
}
export interface AccountRole { id: number; name: string }
export interface MemberPage {
  items: Member[]; total: number; offset: number; has_more: boolean;
  admin_count: number; member_count: number; next_cursor: string | null;
}
export interface MemberFilters {
  q: string; role_id: string; status: '' | 'active' | 'locked'; offset: number; limit: number;
}
export interface Capabilities {
  workspace_ready: boolean; setup_email: boolean; library_permissions: boolean;
  last_active: boolean;
}
export interface CreateMember {
  full_name: string; email: string; role_id: number; library_scopes: LibraryScope[];
  send_setup_email: boolean; password?: string;
}
export interface MemberChanges {
  full_name?: string; email?: string; role_id?: number; is_active?: boolean;
  library_scopes?: LibraryScope[];
}
export interface CreatedMember extends Member { setup_email_status: 'not_requested' | 'sent' | 'failed' }
