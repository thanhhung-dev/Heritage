'use client';

import styles from '../figma-ops.module.css';
import type { AccountRole } from './contracts';
import { roleDisplayName, summarizeAccountCounts } from './helpers';

interface MemberFiltersBarProps {
  search: string;
  roleFilter: string;
  statusFilter: '' | 'active' | 'locked';
  roles: AccountRole[];
  total: number;
  adminCount: number;
  memberCount: number;
  disabled?: boolean;
  onSearchChange: (value: string) => void;
  onRoleFilterChange: (value: string) => void;
  onStatusFilterChange: (value: '' | 'active' | 'locked') => void;
  onClearFilters: () => void;
}

export function MemberFiltersBar({
  search,
  roleFilter,
  statusFilter,
  roles,
  total,
  adminCount,
  memberCount,
  disabled = false,
  onSearchChange,
  onRoleFilterChange,
  onStatusFilterChange,
  onClearFilters,
}: MemberFiltersBarProps) {
  const hasFilters = Boolean(search.trim() || roleFilter || statusFilter);

  return (
    <div className={styles['filter-row']}>
      <input
        type="search"
        className={styles['search-input']}
        placeholder="Search name or email…"
        aria-label="Search members"
        value={search}
        onChange={event => onSearchChange(event.target.value)}
      />
      <select
        className={styles['filter-select']}
        aria-label="Role filter"
        value={roleFilter}
        disabled={disabled}
        onChange={event => onRoleFilterChange(event.target.value)}
      >
        <option value="">Role: All</option>
        {roles.map(role => (
          <option key={role.id} value={String(role.id)}>
            Role: {roleDisplayName(role.name)}
          </option>
        ))}
      </select>
      <select
        className={styles['filter-select']}
        aria-label="Status filter"
        value={statusFilter}
        disabled={disabled}
        onChange={event => onStatusFilterChange(event.target.value as '' | 'active' | 'locked')}
      >
        <option value="">Status: All</option>
        <option value="active">Status: Active</option>
        <option value="locked">Status: Locked</option>
      </select>
      {hasFilters && (
        <button
          type="button"
          className={styles['btn']}
          disabled={disabled}
          onClick={onClearFilters}
        >
          Clear
        </button>
      )}
      <span className={styles['count-label']}>
        {summarizeAccountCounts(total, adminCount, memberCount)}
      </span>
    </div>
  );
}
