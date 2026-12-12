import assert from 'node:assert/strict';
import test from 'node:test';
import { heritageAudioFolder, listHeritageAudio } from '../features/admin/heritages/audio-library';

const heritage = { slug: 'cau-rong', exterior_model_url: 'https://cdn.example/storage/da-nang/cau-rong/models/world.glb',
  interior_model_url: null, card_image_url: null, splash_image_url: null, ambient_audio_url: null,
  alt_ambient_audio_url: null, transition_sfx_url: null, hover_video_url: null };
const folder = { prefix: 'storage/da-nang/cau-rong/audio/', publicBase: 'https://cdn.example' };

test('audio folder uses the place asset path, never guesses a province from a region label', () => {
  assert.deepEqual(heritageAudioFolder(heritage), folder);
  assert.equal(heritageAudioFolder({ ...heritage, slug: 'cau-song-han' }), null);
  assert.equal(heritageAudioFolder({ ...heritage, exterior_model_url: null }), null);
  assert.deepEqual(heritageAudioFolder({ ...heritage, exterior_model_url: null,
    ambient_audio_url: 'https://cdn.example/content/storage/da-nang/cau-rong/audio/ambient.mp3' }),
  { ...folder, publicBase: 'https://cdn.example/content' });
  assert.equal(heritageAudioFolder({ ...heritage, exterior_model_url: 'https://user:pass@cdn.example/storage/da-nang/cau-rong/a.glb' }), null);
});

test('library reads all pages and language subfolders and only returns audio from this place', async () => {
  const calls: URLSearchParams[] = [];
  const file = (key: string) => ({ key, name: key.split('/').pop(), size: 20, updatedAt: null });
  const fetchImpl: typeof fetch = async (input, options) => {
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer test-token');
    assert.equal(options?.cache, 'no-store');
    const query = new URL(String(input), 'http://localhost').searchParams;
    calls.push(query);
    assert.equal(query.get('space'), 'heritage');
    const prefix = query.get('prefix');
    const nested = prefix === folder.prefix + 'vi/';
    return Response.json({ prefix, folders: !nested && !query.has('cursor')
      ? [{ name: 'vi', prefix: folder.prefix + 'vi/' }, { name: 'other', prefix: 'storage/other/audio/' }] : [],
    files: nested ? [file(folder.prefix + 'vi/Thuyết minh #1.mp3')]
      : query.has('cursor') ? [file(folder.prefix + 'second.M4A')]
        : [file(folder.prefix + 'first.wav'), file(folder.prefix + 'text.vtt'),
          file('storage/other/audio/leak.mp3'), file(folder.prefix + '../outside.mp3')],
    nextCursor: !nested && !query.has('cursor') ? 'next-page' : null });
  };
  const result = await listHeritageAudio(folder, 'test-token', new AbortController().signal, fetchImpl);
  assert.equal(result.length, 3);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].get('cursor'), 'next-page');
  assert.ok(result.some(file => file.url === 'https://cdn.example/storage/da-nang/cau-rong/audio/vi/Thuy%E1%BA%BFt%20minh%20%231.mp3'));
});

test('errors, invalid pages, repeated cursors and cancelled requests do not become empty success', async () => {
  const signal = new AbortController().signal;
  await assert.rejects(listHeritageAudio(folder, 'token', signal, async () => new Response(null, { status: 403 })), /quyền/);
  await assert.rejects(listHeritageAudio(folder, 'token', signal, async () => Response.json({ prefix: 'wrong' })), /không hợp lệ/);
  await assert.rejects(listHeritageAudio(folder, 'token', signal, async () => Response.json({
    prefix: folder.prefix, files: [], folders: [], nextCursor: 'repeat',
  })), /tải hết/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(listHeritageAudio(folder, 'token', controller.signal, async () => { throw Error('Should not fetch'); }), { name: 'AbortError' });
});
