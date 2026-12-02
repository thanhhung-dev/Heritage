import { Suspense } from 'react';
import StudioPage from '@/features/admin/StudioPage';

export default function StudioRoute() {
  return (
    <Suspense>
      <StudioPage />
    </Suspense>
  );
}
