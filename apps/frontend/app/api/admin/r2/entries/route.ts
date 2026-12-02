import { createR2BrowserHandler } from '@/server/r2-browser';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = createR2BrowserHandler();
