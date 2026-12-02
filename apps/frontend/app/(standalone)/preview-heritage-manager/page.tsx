import { notFound } from 'next/navigation';
import HeritageManager from '@/features/admin-tours/HeritageManager';
import TourWorkspacePreview from '@/features/admin-tours/TourWorkspacePreview';

export default function HeritageManagerPreview() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <TourWorkspacePreview homeHref="/preview-heritage-manager"><HeritageManager /></TourWorkspacePreview>;
}
