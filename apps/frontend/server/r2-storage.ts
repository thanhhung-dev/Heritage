import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import type { R2Space } from '@/features/knowledge/r2-browser-types';

let cachedClient: { key: string; client: S3Client } | null = null;

function getSharedS3Client(endpoint: string, accessKeyId: string, secretAccessKey: string): S3Client {
  const key = `${endpoint}|${accessKeyId}|${secretAccessKey}`;
  if (cachedClient && cachedClient.key === key) {
    return cachedClient.client;
  }
  const client = new S3Client({
    endpoint,
    region: 'auto',
    forcePathStyle: true,
    maxAttempts: 3,
    credentials: { accessKeyId, secretAccessKey },
    requestHandler: { connectionTimeout: 10000, requestTimeout: 20000 },
  });
  cachedClient = { key, client };
  return client;
}

export function parseR2Space(value: unknown): R2Space {
  if (value === undefined || value === null || value === 'knowledge') return 'knowledge';
  if (value === 'heritage') return 'heritage';
  throw new RangeError('Unknown storage workspace.');
}

export function r2Storage(space: R2Space) {
  const bucket = space === 'heritage' ? process.env.R2_HERITAGE_BUCKET || 'heritage'
    : process.env.R2_KNOWLEDGE_BUCKET || process.env.R2_BUCKET;
  const endpoint = process.env.R2_ENDPOINT_URL;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) throw new Error('R2 server configuration is missing');
  const client = getSharedS3Client(endpoint, accessKeyId, secretAccessKey);
  return { bucket, client };
}

export function storagePermissions(space: R2Space, write = false): string[] {
  return space === 'heritage' ? ['heritage.read', ...(write ? ['heritage.manage'] : [])]
    : ['knowledge.read', 'storage.read', ...(write ? ['storage.manage'] : [])];
}

export function validFolderPrefix(prefix: unknown): prefix is string {
  return typeof prefix === 'string' && prefix.length <= 1024 && !/[\u0000-\u001f\\]/.test(prefix)
    && (prefix === '' || (prefix.endsWith('/') && !prefix.startsWith('/')
      && prefix.slice(0, -1).split('/').every(part => part !== '' && part !== '.' && part !== '..')));
}

export async function rawListing(space: R2Space, prefix: string, cursor: string | undefined, signal: AbortSignal) {
  const { client, bucket } = r2Storage(space);
  const page = await client.send(
    new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, Delimiter: '/', MaxKeys: 100, ContinuationToken: cursor }),
    { abortSignal: signal },
  );
  return { page, bucket };
}
