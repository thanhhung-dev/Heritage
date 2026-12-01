import { ListObjectsV2Command, S3Client, type ListObjectsV2Output } from '@aws-sdk/client-s3';
import { AdminIdentityError, readAdminIdentity, type AdminIdentity } from '@/features/admin-auth/admin-identity';
import type { R2BrowserPage } from '@/features/knowledge/r2-browser-types';

export function mapR2Listing(page: ListObjectsV2Output, bucket: string, prefix: string): R2BrowserPage {
  return {
    bucket, prefix,
    folders: (page.CommonPrefixes ?? []).flatMap(folder => folder.Prefix?.startsWith(prefix)
      ? [{ name: folder.Prefix.slice(prefix.length).replace(/\/$/, ''), prefix: folder.Prefix }] : []),
    files: (page.Contents ?? []).flatMap(file => file.Key?.startsWith(prefix) && file.Key !== prefix && !file.Key.endsWith('/')
      ? [{ name: file.Key.slice(prefix.length), key: file.Key, size: file.Size ?? 0, updatedAt: file.LastModified?.toISOString() ?? null }] : []),
    nextCursor: page.IsTruncated ? page.NextContinuationToken ?? null : null,
  };
}

async function listR2(prefix: string, cursor: string | undefined, signal: AbortSignal): Promise<R2BrowserPage> {
  const bucket = process.env.R2_KNOWLEDGE_BUCKET || process.env.R2_BUCKET;
  const endpoint = process.env.R2_ENDPOINT_URL;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) throw new Error('R2 server configuration is missing');
  const client = new S3Client({ endpoint, region: 'auto', forcePathStyle: true, maxAttempts: 1,
    credentials: { accessKeyId, secretAccessKey },
    requestHandler: { connectionTimeout: 5000, requestTimeout: 15000 },
  });
  try {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix,
      Delimiter: '/', MaxKeys: 100, ContinuationToken: cursor }), { abortSignal: signal });
    return mapR2Listing(page, bucket, prefix);
  } finally {
    client.destroy();
  }
}

/** This handler is imported by the Node server route only; credentials never enter client props. */
export function createR2BrowserHandler({ verify = readAdminIdentity, list = listR2 }: {
  verify?: (token: string) => Promise<AdminIdentity>;
  list?: (prefix: string, cursor: string | undefined, signal: AbortSignal) => Promise<R2BrowserPage>;
} = {}) {
  return async function GET(request: Request): Promise<Response> {
    const respond = (body: unknown, status = 200) => Response.json(body, { status,
      headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
    const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '');
    if (!match) return respond({ detail: 'Please sign in to browse R2 storage.' }, 401);
    try {
      const identity = await verify(match[1]);
      if (!identity.legacy && !identity.user.permissions?.includes('storage.read')) {
        return respond({ detail: 'You do not have permission to browse storage.' }, 403);
      }
    } catch (error) {
      const status = error instanceof AdminIdentityError && [401, 403].includes(error.status) ? error.status : 503;
      return respond({ detail: status === 503 ? 'Unable to verify administrator access. Please try again.' : 'Administrator access required.' }, status);
    }
    const query = new URL(request.url).searchParams;
    const prefix = query.get('prefix') ?? '';
    const cursor = query.get('cursor') ?? undefined;
    if (prefix.length > 1024 || /[\u0000-\u001f\\]/.test(prefix) || (prefix !== '' && !prefix.endsWith('/'))
      || (cursor?.length ?? 0) > 4096) return respond({ detail: 'Invalid folder or pagination cursor.' }, 400);
    try {
      return respond(await list(prefix, cursor, request.signal));
    } catch {
      return respond({ detail: 'Cannot read R2 storage. Check the server R2 configuration and bucket read permission.' }, 503);
    }
  };
}
