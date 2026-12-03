import { DeleteObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { AdminIdentityError, readAdminIdentity, type AdminIdentity } from '@/features/admin-auth/admin-identity';
import type { R2Space } from '@/features/knowledge/r2-browser-types';
import { parseR2Space, r2Storage, storagePermissions, validFolderPrefix } from './r2-storage';

export class FolderError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export interface FolderStore {
  list(prefix: string): Promise<{ keys: { key: string; size: number }[]; truncated: boolean }>;
  put(key: string): Promise<void>;
  remove(key: string): Promise<void>;
}
function folderName(value: unknown): string {
  if (typeof value !== 'string' || !value || value !== value.trim() || value !== value.normalize('NFC')
    || new TextEncoder().encode(value).length > 255 || ['.', '..'].includes(value) || /[\/\\\u0000-\u001f]/.test(value)) {
    throw new FolderError(400, 'Enter a folder name without slashes or control characters (maximum 255 bytes).');
  }
  return value;
}
function prefixValue(value: unknown, mutable = false): string {
  if (!validFolderPrefix(value) || (mutable && !value)) throw new FolderError(400, 'The bucket root cannot be renamed or deleted.');
  return value;
}
export async function createFolder(store: FolderStore, parent: unknown, name: unknown): Promise<string> {
  const prefix = prefixValue(parent) + folderName(name) + '/';
  if (new TextEncoder().encode(prefix).length > 1024) throw new FolderError(400, 'The complete folder path is too long.');
  const existing = await store.list(prefix);
  if (existing.keys.length || existing.truncated) throw new FolderError(409, 'A folder with this name already exists.');
  await store.put(prefix);
  return prefix;
}
async function requireEmpty(store: FolderStore, prefix: string) {
  const page = await store.list(prefix);
  if (page.truncated || page.keys.some(object => object.key !== prefix || object.size !== 0)) {
    throw new FolderError(409, 'This folder contains files or subfolders. Only empty folders can be renamed or deleted.');
  }
  if (!page.keys.length) throw new FolderError(404, 'Folder not found. Refresh the listing.');
}
export async function renameFolder(store: FolderStore, value: unknown, name: unknown): Promise<string> {
  const prefix = prefixValue(value, true);
  await requireEmpty(store, prefix);
  const parent = prefix.slice(0, prefix.lastIndexOf('/', prefix.length - 2) + 1);
  const targetName = folderName(name);
  if (parent + targetName + '/' === prefix) return prefix;
  const destination = await createFolder(store, parent, targetName);
  try {
    await requireEmpty(store, prefix);
    await store.remove(prefix);
  } catch (error) {
    // Roll back only the empty destination marker; never remove child objects.
    try { await requireEmpty(store, destination); await store.remove(destination); } catch {}
    throw error;
  }
  return destination;
}
export async function deleteFolder(store: FolderStore, value: unknown): Promise<void> {
  const prefix = prefixValue(value, true);
  await requireEmpty(store, prefix);
  await store.remove(prefix);
}

export async function withR2Folders<T>(space: R2Space, signal: AbortSignal, action: (store: FolderStore) => Promise<T>) {
  const { bucket, client } = r2Storage(space);
  const store: FolderStore = {
    async list(prefix) {
      const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, MaxKeys: 2 }), { abortSignal: signal });
      return { keys: (page.Contents ?? []).flatMap(object => object.Key ? [{ key: object.Key, size: object.Size ?? 0 }] : []), truncated: page.IsTruncated === true };
    },
    async put(key) { await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: new Uint8Array(0), ContentLength: 0, ContentType: 'application/x-directory', IfNoneMatch: '*' }), { abortSignal: signal }); },
    async remove(key) { await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal }); },
  };
  return action(store);
}

export function createFolderHandler({ verify = readAdminIdentity, execute = withR2Folders }: {
  verify?: (token: string) => Promise<AdminIdentity>;
  execute?: typeof withR2Folders;
} = {}) {
  return async function handle(request: Request): Promise<Response> {
    const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
    const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return respond({ detail: 'Please sign in to manage folders.' }, 401);
    let identity: AdminIdentity;
    try { identity = await verify(token); }
    catch (error) { return respond({ detail: 'Unable to verify administrator access.' }, error instanceof AdminIdentityError && [401, 403].includes(error.status) ? error.status : 503); }
    try {
      if (!request.headers.get('content-type')?.startsWith('application/json')) throw new FolderError(400, 'Expected a JSON folder request.');
      if (Number(request.headers.get('content-length') ?? 0) > 4096) throw new FolderError(413, 'Folder request is too large.');
      const text = await request.text();
      if (text.length > 4096) throw new FolderError(413, 'Folder request is too large.');
      let data: Record<string, unknown>;
      try { const value: unknown = JSON.parse(text); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); data = value as Record<string, unknown>; }
      catch { throw new FolderError(400, 'Invalid JSON folder request.'); }
      const space = parseR2Space(data.space);
      if (!identity.legacy && !storagePermissions(space, true).every(permission => identity.user.permissions?.includes(permission))) return respond({ detail: 'You do not have permission to manage folders in this workspace.' }, 403);
      const result = await execute(space, request.signal, async store => {
        if (request.method === 'POST') return { prefix: await createFolder(store, data.parent, data.name) };
        if (request.method === 'PATCH') return { prefix: await renameFolder(store, data.prefix, data.name) };
        if (request.method === 'DELETE') { await deleteFolder(store, data.prefix); return { deleted: true }; }
        throw new FolderError(405, 'Unsupported folder action.');
      });
      return respond(result, request.method === 'POST' ? 201 : 200);
    } catch (error) {
      if (error instanceof FolderError) return respond({ detail: error.message }, error.status);
      if (error instanceof RangeError) return respond({ detail: 'Unknown storage workspace.' }, 400);
      if (error && typeof error === 'object' && 'name' in error && error.name === 'PreconditionFailed') return respond({ detail: 'This folder already exists. Refresh before continuing.' }, 409);
      if (request.signal.aborted) return new Response(null, { status: 499 });
      console.error('[r2-folders] Folder operation failed:', error);
      return respond({ detail: 'R2 could not complete the folder operation. Check bucket write permission and try again.' }, 503);
    }
  };
}
