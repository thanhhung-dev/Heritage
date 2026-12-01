'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminApiError, adminApi, queryString } from './api';
import type { AuditRecord } from './types';
import { filterAuditEvents, mapApiAudit, type AuditEvent } from './audit-data';
import styles from './figma-ops.module.css';
import { AdminIcon } from './AdminIcon';

interface AuditPageData {
  items: AuditRecord[];
  next_before_id: string | null;
}

const DEMO_AUDIT_EVENTS: AuditEvent[] = [
  {
    id: 'EVT-904',
    timestamp_label: '20 Oct 2026, 09:12',
    actor: 'Hung',
    action: 'Process',
    target_primary: 'Red River oral histories.pdf',
    target_secondary: 'JOB-104 · Revision 1',
    result: 'Processing',
    request_id: 'req-0192a4c1',
    detail_note: 'Started BGE-M3 embedding stage for approved revision 1.',
  },
  {
    id: 'EVT-903',
    timestamp_label: '20 Oct 2026, 09:07',
    actor: 'Hung',
    action: 'Process',
    target_primary: 'Mekong craft survey.pdf',
    target_secondary: 'JOB-103 · Revision 1',
    result: 'Failed',
    request_id: 'req-0192a3f8',
    detail_note: 'Vector index write timed out at 92% progress. Revision remains intact in R2.',
  },
  {
    id: 'EVT-902',
    timestamp_label: '20 Oct 2026, 08:55',
    actor: 'Hung',
    action: 'Approve',
    target_primary: 'Hoi An conservation guide.pdf',
    target_secondary: 'Revision 1 · Central Vietnam',
    result: 'Approved',
    request_id: 'req-0192a290',
    detail_note: 'Verified official citation URL and marked revision 1 eligible for ingestion.',
  },
  {
    id: 'EVT-901',
    timestamp_label: '20 Oct 2026, 08:50',
    actor: 'Linh Tran',
    action: 'Upload',
    target_primary: 'Hue monument inventory.pdf',
    target_secondary: 'vietnam/central/hue-monument-inventory.pdf',
    result: 'Stored',
    request_id: 'req-0192a114',
    detail_note: 'Uploaded 3.2 MB original file to Cloudflare R2 and submitted for review.',
  },
  {
    id: 'EVT-900',
    timestamp_label: '19 Oct 2026, 17:10',
    actor: 'Alex Morgan',
    action: 'Assign role',
    target_primary: 'Mai Nguyen (mai.nguyen@example.com)',
    target_secondary: 'Workspace role → Member',
    result: 'Updated',
    request_id: 'req-01929d02',
    detail_note: 'Granted Member role scoped to Central, Northern, and Southern library folders.',
  },
];

export default function AuditPage() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nextBeforeId, setNextBeforeId] = useState<string | null>(null);
  const requestId = useRef(0);
  const [search, setSearch] = useState('');
  const [actorFilter, setActorFilter] = useState('All');
  const [actionFilter, setActionFilter] = useState('All');
  const [resultFilter, setResultFilter] = useState('All');
  const [selectedId, setSelectedId] = useState<string>(DEMO_AUDIT_EVENTS[1].id);

  const loadAudit = useCallback(async (beforeId?: string) => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const res = await adminApi<AuditPageData>('/audit-log' + queryString({ limit: 50, before_id: beforeId }));
      if (currentRequest !== requestId.current) return;
      const mapped = res.items.map(mapApiAudit);
      setEvents(previous => beforeId
        ? [...previous, ...mapped.filter(event => !previous.some(existing => existing.id === event.id))]
        : mapped);
      setNextBeforeId(res.next_before_id ?? null);
      setIsDemo(false);
      if (!beforeId && mapped[0]) setSelectedId(mapped[0].id);
    } catch (error) {
      if (currentRequest !== requestId.current) return;
      if (error instanceof AdminApiError && [404, 405, 501].includes(error.status) && !beforeId) {
        setEvents(DEMO_AUDIT_EVENTS);
        setIsDemo(true);
        setNextBeforeId(null);
      } else {
        setError(error instanceof Error ? error.message : 'Unable to load activity log.');
      }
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

      {isDemo && (
        <div className={styles['demo-bar']}>
          <span className={styles['demo-tag']}>DEMO DATA</span>
          <span className={styles['demo-desc']}>
            Preview mode · Illustrative audit trail until Backend Audit API is connected · All times UTC
          </span>
        </div>
      )}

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
