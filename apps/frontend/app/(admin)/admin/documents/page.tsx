import { Suspense } from 'react';
import R2BucketBrowser from '@/features/knowledge/R2BucketBrowser';
export default function DocumentsPage() { return <Suspense><R2BucketBrowser key="knowledge" space="knowledge" /></Suspense>; }
