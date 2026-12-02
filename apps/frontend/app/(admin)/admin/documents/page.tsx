import { Suspense } from 'react';
import { DocumentLibrary } from '@/features/knowledge/DocumentLibrary';

export default function DocumentsPage() {
  return (
    <Suspense>
      <DocumentLibrary />
    </Suspense>
  );
}
