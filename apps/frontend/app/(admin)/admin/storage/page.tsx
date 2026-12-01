import { Suspense } from 'react';
import R2BucketBrowser from '@/features/knowledge/R2BucketBrowser';

export default function StoragePage() {
  return <Suspense><R2BucketBrowser /></Suspense>;
}
