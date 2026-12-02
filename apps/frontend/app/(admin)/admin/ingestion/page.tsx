import { Suspense } from 'react';
import IngestionPage from '@/features/admin/IngestionPage';

export default function AdminIngestionRoute() {
  return (
    <Suspense>
      <IngestionPage />
    </Suspense>
  );
}
