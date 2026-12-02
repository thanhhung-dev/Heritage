import { redirect } from 'next/navigation';

export default function JobRoute({ params }: { params: { jobId: string } }) {
  redirect('/admin/ingestion?job=' + encodeURIComponent(params.jobId));
}
