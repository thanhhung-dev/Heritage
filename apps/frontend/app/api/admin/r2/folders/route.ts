import { createFolderHandler } from '@/server/r2-folders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handle = createFolderHandler();
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
