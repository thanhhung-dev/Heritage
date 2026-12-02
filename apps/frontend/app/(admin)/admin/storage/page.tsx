import { redirect } from 'next/navigation';

export default function StoragePage({ searchParams }: { searchParams: { prefix?: string } }) {
  redirect('/admin/documents' + (searchParams.prefix ? '?' + new URLSearchParams({ prefix: searchParams.prefix }) : ''));
}
