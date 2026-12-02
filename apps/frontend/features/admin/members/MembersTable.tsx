'use client';

import styles from '../figma-ops.module.css';
import type { Member } from './contracts';
import {
  formatUtcTimestamp,
  isMemberActive,
  memberDisplayName,
  memberStatusLabel,
  paginationRange,
  roleDisplayName,
} from './helpers';

interface MembersTableProps {
  items: Member[];
  selectedId: number | null;
  currentAccountId: string | number | undefined;
  canManage: boolean;
  loading: boolean;
  busy: boolean;
  error: string;
  lastActiveEnabled: boolean;
  offset: number;
  limit: number;
  total: number;
  hasMore: boolean;
  compact?: boolean;
  onSelect: (id: number) => void;
  onToggleLock: (member: Member) => void;
  onPageChange: (nextOffset: number) => void;
}

export function MembersTable({
  items,
  selectedId,
  currentAccountId,
  canManage,
  loading,
  busy,
  error,
  lastActiveEnabled,
  offset,
  limit,
  total,
  hasMore,
  compact = false,
  onSelect,
  onToggleLock,
  onPageChange,
}: MembersTableProps) {
  const isSelf = (id: number) => String(id) === String(currentAccountId ?? '');
  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div>
      <div className={styles['table-box']}>
        <table className={styles['table']} style={compact ? { minWidth: 0 } : undefined}>
          <thead>
            <tr>
              <th>Name</th>
              {!compact && <th>Email</th>}
              <th>Role</th>
              <th>Account status</th>
              {!compact && (
                <>
                  <th>{lastActiveEnabled ? 'Last active (UTC)' : 'Updated (UTC)'}</th>
                  <th>Actions</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {items.map(row => {
              const displayName = memberDisplayName(row);
              const active = isMemberActive(row);
              const status = memberStatusLabel(row);
              const statusClass =
                status === 'Active'
                  ? styles['status-pill-ok']
                  : status === 'Pending setup'
                    ? styles['status-pill-warn']
                    : styles['status-pill-muted'];
              const timestamp = lastActiveEnabled ? row.last_active_at : row.updated_at;
              const emptyTimeLabel = lastActiveEnabled ? 'Never' : 'Not recorded';

              return (
                <tr
                  key={row.id}
                  className={!compact && selectedId === row.id ? styles['row-selected'] : undefined}
                  onClick={() => onSelect(row.id)}
                >
                  <td>
                    <div className={styles['cell-primary']}>{displayName}</div>
                    {row.full_name && row.full_name.trim() !== row.username && (
                      <div className={styles['cell-secondary']}>@{row.username}</div>
                    )}
                  </td>
                  {!compact && <td>{row.email}</td>}
                  <td>
                    <span className={styles['status-pill']}>{roleDisplayName(row.role)}</span>
                  </td>
                  <td>
                    <span className={`${styles['status-pill']} ${statusClass}`}>{status}</span>
                  </td>
                  {!compact && (
                    <>
                      <td>{formatUtcTimestamp(timestamp, emptyTimeLabel)}</td>
                      <td>
                        <div className={styles['header-actions']}>
                          <button
                            type="button"
                            className={styles['row-action-btn']}
                            onClick={event => {
                              event.stopPropagation();
                              onSelect(row.id);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={styles['row-action-btn']}
                            disabled={busy || loading || !canManage || isSelf(row.id)}
                            onClick={event => {
                              event.stopPropagation();
                              onToggleLock(row);
                            }}
                          >
                            {active ? 'Lock' : 'Unlock'}
                          </button>
                        </div>
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!items.length && (
          <p className={styles['info-note']}>
            {loading
              ? 'Loading database accounts…'
              : error
                ? 'Database accounts could not be loaded.'
                : 'No accounts match the active filters.'}
          </p>
        )}
      </div>

      {!compact && (
        <div className={styles['table-footer']}>
          <span>{loading ? 'Refreshing accounts…' : paginationRange(offset, items.length, total)}</span>
          <div className={styles['pagination-bar']}>
            <button
              type="button"
              className={styles['pagination-btn']}
              disabled={loading || busy || offset <= 0}
              onClick={() => onPageChange(Math.max(0, offset - limit))}
            >
              Previous
            </button>
            <span className={styles['pagination-page']}>
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              className={styles['pagination-btn']}
              disabled={loading || busy || !hasMore}
              onClick={() => onPageChange(offset + limit)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
