import { adminApi, jsonBody, queryString } from '../api';
import type { AccountRole, Capabilities, CreatedMember, CreateMember, LibraryScope, Member, MemberChanges, MemberFilters, MemberPage } from './contracts';

export const memberClient = {
  list: (filters: MemberFilters, signal?: AbortSignal) => adminApi<MemberPage>(`/members${queryString({ ...filters })}`, { signal }),
  roles: (signal?: AbortSignal) => adminApi<AccountRole[]>('/members/roles', { signal }),
  capabilities: (signal?: AbortSignal) => adminApi<Capabilities>('/members/capabilities', { signal }),
  libraries: (signal?: AbortSignal) => adminApi<LibraryScope[]>('/members/libraries', { signal }),
  create: (input: CreateMember) => adminApi<CreatedMember>('/members', { method: 'POST', ...jsonBody(input) }),
  update: (member: Member, changes: MemberChanges) => adminApi<Member>(`/members/${member.id}`, {
    method: 'PATCH', ...jsonBody({ ...changes, expected_updated_at: member.updated_at }),
  }),
  resendSetup: (member: Member) => adminApi<{ status: 'sent' | 'failed' }>(`/members/${member.id}/setup-email`, {
    method: 'POST', ...jsonBody({ expected_updated_at: member.updated_at }),
  }),
};
