import { Suspense } from 'react';
import ToursPage from '@/features/admin/ToursPage';

export default function ToursRoute() {
  return (
    <Suspense>
      <ToursPage />
    </Suspense>
  );
}
