import assert from 'node:assert/strict';
import test from 'node:test';
import { knowledgeApi } from '../services/knowledge.service';
import { readKnowledgePage } from '../features/knowledge/folder-state';

test('library preview preserves immediate-child folder boundaries', async () => {
  // Without a browser session the unavailable API uses the existing preview fixture.
  const root = await readKnowledgePage(knowledgeApi);
  assert.equal(root.prefix, 'vietnam/');
  assert.equal(root.preview, true);
  assert.equal(root.folders.length, 3);
  assert.equal(root.files.length, 0);
  const central = await readKnowledgePage(knowledgeApi, 'vietnam/central/');
  assert.equal(central.files.length, 3);
  assert.equal(central.preview, true);
  assert.ok(central.files.every(file => file.key === central.prefix + file.name));
  const unknown = await readKnowledgePage(knowledgeApi, 'vietnam/central/missing/');
  assert.equal(unknown.files.length, 0);
});
