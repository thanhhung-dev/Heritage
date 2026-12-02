'use client';

import styles from '../figma-ops.module.css';
import type { LibraryScope } from './contracts';
import { scopeKeyId } from './helpers';

interface LibraryScopeSelectorProps {
  catalog: LibraryScope[];
  selected: LibraryScope[];
  isAdmin: boolean;
  disabled?: boolean;
  unavailableReason?: string;
  onChange: (next: LibraryScope[]) => void;
}

export function LibraryScopeSelector({
  catalog,
  selected,
  isAdmin,
  disabled = false,
  unavailableReason = '',
  onChange,
}: LibraryScopeSelectorProps) {
  if (isAdmin) {
    return (
      <div className={styles['info-note']}>
        Administrators have full access across the entire Heritage knowledge library. Folder-level restrictions are not required.
      </div>
    );
  }

  if (unavailableReason) {
    return (
      <div className={styles['info-note']} role="status">
        {unavailableReason}
      </div>
    );
  }

  const selectedKeys = new Set(selected.map(scopeKeyId));

  function toggleScope(scope: LibraryScope) {
    if (disabled) return;
    const key = scopeKeyId(scope);
    if (selectedKeys.has(key)) {
      onChange(selected.filter(item => scopeKeyId(item) !== key));
      return;
    }
    onChange([...selected, scope]);
  }

  function removeScope(scope: LibraryScope) {
    if (disabled) return;
    const key = scopeKeyId(scope);
    onChange(selected.filter(item => scopeKeyId(item) !== key));
  }

  return (
    <div className={styles['scope-picker']}>
      {selected.length > 0 ? (
        <div className={styles['scope-chip-list']} aria-label="Selected library folders">
          {selected.map(scope => {
            const key = scopeKeyId(scope);
            const displayLabel = scope.label || scope.prefix || scope.bucket;
            return (
              <span key={key} className={styles['scope-chip']}>
                <span>{displayLabel}</span>
                <button
                  type="button"
                  className={styles['scope-chip-remove']}
                  aria-label={`Remove ${displayLabel}`}
                  disabled={disabled}
                  onClick={() => removeScope(scope)}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      ) : (
        <span className={styles['field-hint']}>
          No folders selected yet. Select one or more R2 folders below to grant read access.
        </span>
      )}

      {catalog.length > 0 ? (
        <div className={styles['scope-option-grid']} role="group" aria-label="Available R2 library folders">
          {catalog.map(scope => {
            const key = scopeKeyId(scope);
            const active = selectedKeys.has(key);
            const title = scope.label || scope.prefix || scope.bucket;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                disabled={disabled}
                className={`${styles['scope-option']} ${active ? styles['scope-option-active'] : ''}`}
                onClick={() => toggleScope(scope)}
              >
                <span>{title}</span>
                <span className={styles['field-hint']}>{scope.prefix || `${scope.bucket} (root)`}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <span className={styles['field-hint']}>
          No library folders were returned by the configured R2 bucket.
        </span>
      )}
    </div>
  );
}
