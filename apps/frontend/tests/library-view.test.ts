import assert from 'node:assert/strict';
import test from 'node:test';
import { libraryEntries, type LibraryFilters } from '../features/knowledge/library-view';
import type { DocumentRecord } from '../features/admin/types';
import type { KnowledgePage } from '../features/knowledge/types';
const page: KnowledgePage = { bucket: 'knowledge-heritage', prefix: 'knowledge/', folders: [{ name: 'tài liệu', prefix: 'knowledge/tài liệu/' }],
  files: [{ name: 'Di sản Huế.md', key: 'knowledge/Di sản Huế.md', size: 100, lastModified: '2026-12-01T00:00:00Z' },
    { name: 'inventory.json', key: 'knowledge/inventory.json', size: 200, lastModified: '2026-12-02T00:00:00Z' }], nextContinuationToken: 'more' };
const filters: LibraryFilters = { search: '', kind: 'all', review: 'all', ingestion: 'all', sort: 'name' };
const doc = { object_key: 'knowledge/Di sản Huế.md', review_status: 'approved', status: 'indexed' } as DocumentRecord;
test('library search matches Vietnamese accents and preserves actual R2 keys', () => {
  const result = libraryEntries(page, [], { ...filters, search: 'di san hue' });
  assert.equal(result.length, 1); assert.equal(result[0].id, 'file:knowledge/Di sản Huế.md');
  assert.equal(libraryEntries(page, [], { ...filters, search: 'tai lieu' })[0].kind, 'folder');
  assert.equal(libraryEntries(page, [], { ...filters, search: 'missing' }).length, 0);
  const temples = { ...page, folders: [{ name: 'Đền Trần', prefix: 'knowledge/Đền Trần/' }] };
  assert.equal(libraryEntries(temples, [], { ...filters, search: 'den tran' })[0].name, 'Đền Trần');
});
test('filters apply to loaded immediate children and folders remain first when sorting files', () => {
  assert.deepEqual(libraryEntries(page, [doc], { ...filters, sort: 'updated' }).map(entry => entry.name), ['tài liệu', 'inventory.json', 'Di sản Huế.md']);
  assert.equal(libraryEntries(page, [], { ...filters, kind: 'folder' }).length, 1);
  assert.equal(libraryEntries(page, [doc], { ...filters, review: 'approved' })[0].name, 'Di sản Huế.md');
  assert.equal(libraryEntries(page, [doc], { ...filters, ingestion: 'not_run' })[0].name, 'inventory.json');
  assert.equal(page.files[0].name, 'Di sản Huế.md');
  assert.deepEqual(libraryEntries(null, [], filters), []);
});
