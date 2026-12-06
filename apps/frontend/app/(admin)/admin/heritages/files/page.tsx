import { Suspense } from 'react';
import R2BucketBrowser from '@/features/knowledge/R2BucketBrowser';

export default function HeritageFilesPage() {
  return (
    <Suspense>
      <R2BucketBrowser key="heritage" space="heritage" />
    </Suspense>
  );
}
