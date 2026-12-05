import type { LibraryScope, Member } from './contracts';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseUtc(value: string): number {
  const normalized = value.replace(' ', 'T');
  return Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized) ? normalized : `${normalized}Z`);
}

export function memberDisplayName(member: Pick<Member, 'full_name' | 'username' | 'email'>): string {
  const fullName = member.full_name?.trim();
  if (fullName) return fullName;
  const username = member.username?.trim();
  return username || member.email;
}

export function isMemberActive(
  member: Pick<Member, 'is_active' | 'locked_until'>,
  nowMs = Date.now(),
): boolean {
  if (!member.is_active) return false;
  if (!member.locked_until) return true;
  const parsed = parseUtc(member.locked_until);
  return !Number.isNaN(parsed) && parsed <= nowMs;
}

export function memberStatusLabel(
  member: Pick<Member, 'is_active' | 'locked_until' | 'setup_required'>,
  nowMs = Date.now(),
): 'Active' | 'Pending setup' | 'Locked' {
  if (!isMemberActive(member, nowMs)) return 'Locked';
  if (member.setup_required) return 'Pending setup';
  return 'Active';
}

export function roleDisplayName(name: string): string {
  const normalized = name.trim().toUpperCase();
  if (normalized === 'ADMIN') return 'Admin';
  if (normalized === 'USER') return 'Member';
  return name.trim() || 'Member';
}

export function isAdminRole(name: string): boolean {
  return name.trim().toUpperCase() === 'ADMIN';
}

export function formatUtcTimestamp(value: string | null, fallback = 'Not recorded'): string {
  if (!value) return fallback;
  const date = new Date(parseUtc(value));
  if (Number.isNaN(date.getTime())) return fallback;
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const min = String(date.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function summarizeAccountCounts(total: number, adminCount: number, memberCount: number): string {
  const accountUnit = total === 1 ? 'account' : 'accounts';
  const adminUnit = adminCount === 1 ? 'Admin' : 'Admins';
  const memberUnit = memberCount === 1 ? 'Member' : 'Members';
  return `${total} ${accountUnit} · ${adminCount} ${adminUnit} · ${memberCount} ${memberUnit}`;
}

export function paginationRange(offset: number, count: number, total: number): string {
  if (total <= 0 || count <= 0) return 'Showing 0 of 0 accounts';
  const start = offset + 1;
  const end = Math.min(offset + count, total);
  return `Showing ${start}–${end} of ${total} accounts`;
}

export function scopeKeyId(scope: Pick<LibraryScope, 'bucket' | 'prefix'>): string {
  return `${scope.bucket}::${scope.prefix}`;
}

export function sameLibraryScopes(left: LibraryScope[], right: LibraryScope[]): boolean {
  if (left.length !== right.length) return false;
  const leftKeys = left.map(scopeKeyId).sort();
  const rightKeys = right.map(scopeKeyId).sort();
  return leftKeys.every((key, index) => key === rightKeys[index]);
}

export function validateCreateMemberForm(input: {
  fullName: string;
  email: string;
  roleId: string;
  sendSetupEmail: boolean;
  password: string;
}): string | null {
  if (!input.fullName.trim()) return 'Full name is required.';
  const email = input.email.trim();
  if (!email) return 'Email address is required.';
  if (!EMAIL_PATTERN.test(email)) return 'Enter a valid email address.';
  if (!input.roleId) return 'Select an account role.';
  if (!input.sendSetupEmail) {
    if (!input.password) return 'Enter an initial password or send a setup email.';
    if (input.password.length < 12) return 'Initial password must be at least 12 characters.';
  }
  return null;
}

export function formatErrorMessage(error: unknown, fallback = 'Unable to complete the request.'): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}
