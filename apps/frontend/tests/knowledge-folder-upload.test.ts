import assert from 'node:assert/strict';
import test from 'node:test';
import { uploadLocation, readDroppedUploads } from '../features/knowledge/upload-selection';
import { KnowledgeUploadQueue } from '../features/knowledge/upload-queue';
import type { KnowledgeApi } from '../features/knowledge/types';
import { invalidateUploadedFolders } from '../features/knowledge/folder-state';
import type { KnowledgePage } from '../features/knowledge/types';

function selected(name: string, relativePath: string) {
  const file = new File(['source'], name);
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  return file;
}

test('folder selection preserves its root, nested paths and Vietnamese names at any destination', () => {
  const file = selected('Di sản.md', 'Huế/kiến-trúc/Di sản.md');
  assert.deepEqual(uploadLocation(file, 'curated/vi/'), { folder: 'curated/vi/Huế/kiến-trúc/', relativePath: 'Huế/kiến-trúc/Di sản.md' });
  assert.equal(uploadLocation(file, '').folder, 'Huế/kiến-trúc/');
  assert.equal(uploadLocation(selected('source.md', ''), 'knowledge/').folder, 'knowledge/');
  for (const path of ['../source.md', 'Root/../source.md', '/Root/source.md', 'Root//source.md', 'Root\\source.md', 'Root/ source.md', 'Root/other.md', 'bad\u0000/source.md']) {
    assert.throws(() => uploadLocation(selected('source.md', path), 'knowledge/'), path);
  }
  assert.throws(() => uploadLocation(selected('source.md', 'é'.repeat(128) + '/source.md'), ''));
  assert.throws(() => uploadLocation(file, 'x/'.repeat(510)), /1,024/);
});

test('recursive drops read all directory batches and report empty folders without flattening files', async () => {
  const leaf = (name: string) => ({ name, isFile: true, isDirectory: false, file: (resolve: (file: File) => void) => resolve(new File(['text'], name)) });
  const directory = (name: string, batches: unknown[][]) => ({ name, isFile: false, isDirectory: true,
    createReader: () => { let index = 0; return { readEntries: (resolve: (entries: unknown[]) => void) => resolve(batches[index++] ?? []) }; } });
  const root = directory('Heritage', [[leaf('source.md')], [directory('nested', [[leaf('source.md')]]), directory('empty', [])]]);
  const data = { items: [{ kind: 'file', webkitGetAsEntry: () => root, getAsFile: () => null }], files: [] } as unknown as DataTransfer;
  const result = await readDroppedUploads(data);
  assert.deepEqual(result.files.map(file => file.relativePath), ['Heritage/source.md', 'Heritage/nested/source.md']);
  assert.equal(result.emptyFolders, 1);
  const fallback = await readDroppedUploads({ items: [], files: [new File(['text'], 'plain.txt')] } as unknown as DataTransfer);
  assert.equal(fallback.files[0].relativePath, 'plain.txt');
});

test('verified uploads invalidate every ancestor listing without discarding unrelated folders', () => {
  const cached = Object.fromEntries(['', 'knowledge/', 'knowledge/Huế/', 'knowledge/Huế/nested/', 'knowledge/Huế-other/', 'curated/'].map(prefix => [prefix,
    { bucket: 'knowledge-heritage', prefix, folders: [], files: [], nextContinuationToken: null } satisfies KnowledgePage]));
  assert.deepEqual(Object.keys(invalidateUploadedFolders(cached, 'knowledge/Huế/nested/source.md')), ['knowledge/Huế-other/', 'curated/']);
  assert.equal(Object.keys(cached).length, 6, 'The current render snapshot must not be mutated');
});

test('queue distinguishes same-named files in different folders and only publishes verified objects', async () => {
  const requests: string[] = [], published: string[] = [];
  let release!: () => void;
  const verification = new Promise<void>(resolve => { release = resolve; });
  const api = {
    async beginUpload(data: { folder: string; filename: string }) {
      const key = data.folder + data.filename; requests.push(key);
      return { uploadId: key, objectKey: key, expiresIn: 600, uploadTransport: 'server' };
    },
    async complete(key: string) {
      await verification;
      return { uploadId: key, status: 'stored', object: { bucket: 'knowledge-heritage', key } };
    },
  } as KnowledgeApi;
  const queue = new KnowledgeUploadQueue(api, async () => {}, { onStored: object => published.push(object.key) });
  try {
    assert.deepEqual(queue.add([selected('source.md', 'Root/a/source.md'), selected('source.md', 'Root/b/source.md')], 'knowledge/'), []);
    assert.match(queue.add([selected('source.md', 'Root/a/source.md')], 'knowledge/')[0], /already/);
    assert.equal(queue.add([selected('bad.exe', 'Root/bad.exe')], 'knowledge/').length, 1);
    assert.equal(queue.getSnapshot().length, 2);
    assert.deepEqual(queue.getSnapshot().map(entry => entry.destination), ['knowledge/', 'knowledge/']);
    queue.start(); await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(requests.sort(), ['knowledge/Root/a/source.md', 'knowledge/Root/b/source.md']);
    assert.equal(published.length, 0); assert.ok(queue.getSnapshot().every(entry => entry.state === 'verifying'));
    release();
    for (let i = 0; i < 100 && queue.getSnapshot().some(entry => entry.state !== 'stored'); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(published.length, 2); assert.ok(queue.getSnapshot().every(entry => entry.state === 'stored'));
  } finally { release(); queue.dispose(); }
});
