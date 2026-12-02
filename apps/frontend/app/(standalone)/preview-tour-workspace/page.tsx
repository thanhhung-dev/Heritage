import { notFound } from 'next/navigation';
import TourWorkspace from '@/features/admin-tours/TourWorkspacePreview';

export default function TourWorkspacePreview() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <TourWorkspace />;
}
