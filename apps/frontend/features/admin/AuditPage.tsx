'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { filterAuditEvents, mapApiAudit, type AuditEvent } from './audit-data';
import { opsAdminClient } from './ops/client';
import styles from './figma-ops.module.css';
import { AdminIcon } from './AdminIcon';

export default function AuditPage() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nextBeforeId, setNextBeforeId] = useState<string | null>(null);
  const requestId = useRef(0);
  const [search, setSearch] = useState('');
  const [actorFilter, setActorFilter] = useState('All');
  const [actionFilter, setActionFilter] = useState('All');
  const [resultFilter, setResultFilter] = useState('All');
  const [selectedId, setSelectedId] = useState<string>('');

  const loadAudit = useCallback(async (beforeId?: string) => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const res = await opsAdminClient.listAuditEvents({ limit: 50, before_id: beforeId });
      if (currentRequest !== requestId.current) return;
      const mapped = res.items.map(mapApiAudit);
      setEvents(previous => beforeId
        ? [...previous, ...mapped.filter(event => !previous.some(existing => existing.id === event.id))]
        : mapped);
      setNextBeforeId(res.next_before_id ?? null);
      if (!beforeId && mapped[0]) setSelectedId(mapped[0].id);
    } catch (error) {
      if (currentRequest !== requestId.current) return;
      if (!beforeId) setEvents([]);
      setError(error instanceof Error ? error.message : 'Unable to load activity log.');
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAudit();
    return () => { requestId.current += 1; };
  }, [loadAudit]);

  const actors = useMemo(
    () => Array.from(new Set(events.map(e => e.actor))),
    [events]
  );

  const actions = Array.from(new Set(events.map(event => event.action)));
  const results = Array.from(new Set(events.map(event => event.result)));
  const filtered = useMemo(() => filterAuditEvents(events, search, actorFilter, actionFilter, resultFilter),
    [events, search, actorFilter, actionFilter, resultFilter]);

  const selected = useMemo(
    () => filtered.find(e => e.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId]
  );

  function clearFilters() {
    setSearch('');
    setActorFilter('All');
    setActionFilter('All');
    setResultFilter('All');
  }

  return (
    <section className={styles['page']} aria-label="Activity log" aria-busy={loading}>
      <header className={styles['header']}>
        <div className={styles['header-copy']}>
          <h1>Activity log</h1>
          <p>Trace document uploads, edits, review decisions, and ingestion outcomes.</p>
        </div>
        <div className={styles['header-actions']}>
          <button type="button" className={styles['btn']} disabled={loading} onClick={() => void loadAudit()}>
            <AdminIcon name="refresh" size={16} />{loading ? 'Loading…' : 'Refresh log'}
          </button>
        </div>
      </header>

      {error && <div className={styles['info-note']} role="alert">{error}</div>}



      {/* Figma 999:19869 Audit Filters */}
      <div className={styles['filter-row']}>
        <input
          type="search"
          className={styles['search-input']}
          placeholder="Search target or event…"
          aria-label="Search target or event"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <select
          className={styles['filter-select']}
          aria-label="Actor filter"
          value={actorFilter}
          onChange={e => setActorFilter(e.target.value)}
        >
          <option value="All">Actor: All</option>
          {actors.map(actor => (
            <option key={actor} value={actor}>
              Actor: {actor}
            </option>
          ))}
        </select>
        <select
          className={styles['filter-select']}
          aria-label="Action filter"
          value={actionFilter}
          onChange={e => setActionFilter(e.target.value)}
        >
          <option value="All">Action: All</option>
          {actions.map(action => <option key={action} value={action}>Action: {action}</option>)}
        </select>
        <select
          className={styles['filter-select']}
          aria-label="Result filter"
          value={resultFilter}
          onChange={e => setResultFilter(e.target.value)}
        >
          <option value="All">Result: All</option>
          {results.map(result => <option key={result} value={result}>Result: {result}</option>)}
        </select>
        <div className={styles['spacer']} />
        <button type="button" className={styles['btn']} onClick={clearFilters}>
          Clear filters
        </button>
      </div>

      {/* Audit Events Table */}
      <div className={styles['stack']}>
        <div className={styles['table-box']}>
          <table className={styles['table']}>
            <thead>
              <tr>
                <th style={{ width: 185 }}>Timestamp (UTC)</th>
                <th style={{ width: 150 }}>Actor</th>
                <th style={{ width: 150 }}>Action</th>
                <th>Target / context</th>
                <th style={{ width: 155 }}>Result</th>
                <th style={{ width: 85 }}>Details</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: '#928f86' }}>
                    {loading ? 'Loading activity log…' : 'No audit events match the current filters.'}
                  </td>
                </tr>
              ) : (
                filtered.map(ev => {
                  const isSelected = selected?.id === ev.id;
                  return (
                    <tr
                      key={ev.id}
                      className={isSelected ? styles['row-selected'] : undefined}
                      onClick={() => setSelectedId(ev.id)}
                    >
                      <td>{ev.timestamp_label}</td>
                      <td>{ev.actor}</td>
                      <td>{ev.action}</td>
                      <td>
                        <div className={styles['cell-primary']}>{ev.target_primary}</div>
                        <div className={styles['cell-secondary']}>{ev.target_secondary}</div>
                      </td>
                      <td>
                        <span
                          className={`${styles['status-pill']} ${
                            ev.result === 'Failed'
                              ? styles['status-pill-danger']
                              : ev.result === 'Approved' || ev.result === 'Stored'
                                ? styles['status-pill-ok']
                                : ''
                          }`}
                        >
                          {ev.result}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={styles['row-action-btn']}
                          onClick={() => setSelectedId(ev.id)}
                        >
                          Details
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className={styles['table-footer']}>
          <span>
            Showing {filtered.length} of {events.length} events · Immutable audit trail
          </span>
          {nextBeforeId && <button type="button" className={styles['btn']} disabled={loading}
            onClick={() => void loadAudit(nextBeforeId)}>Load more events</button>}
        </div>
      </div>

      {/* Selected Event Details Card */}
      {selected && (
        <article className={styles['card']}>
          <div className={styles['card-heading']}>
            <h2>Selected event details</h2>
            <p>
              {selected.id} · {selected.timestamp_label} UTC
            </p>
          </div>

          <div className={styles['meta-grid-3']}>
            <div className={styles['meta-field']}>
              <span className={styles['meta-label']}>Actor</span>
              <span className={styles['meta-value']}>{selected.actor}</span>
            </div>
            <div className={styles['meta-field']}>
              <span className={styles['meta-label']}>Action &amp; Outcome</span>
              <span className={styles['meta-value']}>
                {selected.action} · {selected.result}
              </span>
            </div>
            <div className={styles['meta-field']}>
              <span className={styles['meta-label']}>Correlation / Request ID</span>
              <span className={styles['meta-value']}>{selected.request_id}</span>
            </div>
          </div>

          <div className={styles['meta-grid-2']}>
            <div className={styles['meta-field']}>
              <span className={styles['meta-label']}>Target resource</span>
              <span className={styles['meta-value']}>
                {selected.target_primary} ({selected.target_secondary})
              </span>
            </div>
            <div className={styles['meta-field']}>
              <span className={styles['meta-label']}>Summary</span>
              <span className={styles['meta-value']}>{selected.detail_note}</span>
            </div>
          </div>
        </article>
      )}
    </section>
  );
}
