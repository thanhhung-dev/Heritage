import type { AuditRecord } from './types';

export interface AuditEvent {
  id: string;
  timestamp_label: string;
  actor: string;
  action: string;
  target_primary: string;
  target_secondary: string;
  result: string;
  request_id: string;
  detail_note: string;
}

/** Keep server outcomes intact: a successful write is not necessarily an approval. */
export function mapApiAudit(row: AuditRecord): AuditEvent {
  const timestamp = new Date(row.created_at);
  return {
    id: row.id,
    timestamp_label: Number.isNaN(timestamp.getTime()) ? 'Unknown time' : timestamp.toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
    }),
    actor: row.actor_account_id !== null ? `Account #${row.actor_account_id}` : 'System',
    action: row.action || 'Unknown action',
    target_primary: row.resource_type,
    target_secondary: row.resource_id ?? 'Workspace',
    result: row.result ? row.result.charAt(0).toUpperCase() + row.result.slice(1) : 'Unknown',
    request_id: row.request_id ?? '—',
    detail_note: JSON.stringify(row.metadata ?? {}),
  };
}

export function filterAuditEvents(events: AuditEvent[], search: string, actor: string, action: string, result: string) {
  const query = search.trim().toLowerCase();
  return events.filter(event =>
    (actor === 'All' || event.actor === actor) &&
    (action === 'All' || event.action === action) &&
    (result === 'All' || event.result === result) &&
    `${event.target_primary} ${event.target_secondary} ${event.actor} ${event.action} ${event.id} ${event.request_id}`
      .toLowerCase().includes(query)
  );
}
