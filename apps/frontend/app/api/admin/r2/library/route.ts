import { createR2LibraryHandler } from '@/server/r2-library';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handle = createR2LibraryHandler();
export { handle as GET, handle as POST, handle as PUT, handle as DELETE };
