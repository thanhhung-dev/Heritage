import assert from 'node:assert/strict';
import test from 'node:test';
import { filterAuditEvents, mapApiAudit } from '../features/admin/audit-data';
import type { AuditRecord } from '../features/admin/types';

const record: AuditRecord = {
  id: '12345678-abcd-0000-0000-000000000001', action: 'member.update', resource_type: 'member',
  resource_id: '42', actor_account_id: 7, result: 'success', request_id: 'req-42',
  created_at: '2026-10-20T09:12:00Z', metadata: { role: 'CONTENT_EDITOR' },
};

test('audit preserves unique identifiers, raw actions and successful outcomes', () => {
  const event = mapApiAudit(record);
  assert.equal(event.id, record.id);
  assert.equal(event.action, 'member.update');
  assert.equal(event.result, 'Success');
  assert.equal(event.actor, 'Account #7');
  assert.match(event.timestamp_label, /09:12/);
  assert.equal(mapApiAudit({ ...record, created_at: '2026-10-20T16:12:00+07:00' }).timestamp_label, event.timestamp_label);
  assert.notEqual(mapApiAudit({ ...record, id: record.id + '2' }).id, event.id);
});

test('audit handles system actors, unknown timestamps and failed outcomes', () => {
  const event = mapApiAudit({ ...record, actor_account_id: null, created_at: 'invalid', result: 'failed', request_id: null });
  assert.equal(event.actor, 'System');
  assert.equal(event.timestamp_label, 'Unknown time');
  assert.equal(event.result, 'Failed');
  assert.equal(event.request_id, '—');
});

test('audit filters combine actor, arbitrary API action, result and request ID search', () => {
  const events = [mapApiAudit(record), mapApiAudit({ ...record, id: 'other', result: 'failed' })];
  assert.deepEqual(filterAuditEvents(events, ' REQ-42 ', 'Account #7', 'member.update', 'Success'), [events[0]]);
  assert.deepEqual(filterAuditEvents(events, '', 'All', 'All', 'All'), events);
  assert.deepEqual(filterAuditEvents(events, '', 'System', 'All', 'All'), []);
  assert.deepEqual(filterAuditEvents(events, 'not-present', 'All', 'All', 'All'), []);
});
