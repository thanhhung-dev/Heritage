import type { DocumentRecord } from '@/features/admin/types';
import type { KnowledgeFile, KnowledgeFolder, KnowledgePage } from './types';

export type LibraryEntry = { kind: 'folder'; id: string; name: string; folder: KnowledgeFolder }
  | { kind: 'file'; id: string; name: string; file: KnowledgeFile; document?: DocumentRecord };
export type LibrarySort = 'name' | 'updated' | 'size';
export interface LibraryFilters { search: string; kind: 'all' | 'file' | 'folder'; review: string; ingestion: string; sort: LibrarySort }
const normalized = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('vi').replace(/đ/g, 'd');

/** Filters describe loaded immediate children, never a bucket-wide search. */
export function libraryEntries(page: KnowledgePage | null, documents: DocumentRecord[], filters: LibraryFilters): LibraryEntry[] {
  if (!page) return [];
  const registered = new Map(documents.map(document => [document.object_key, document]));
  const entries: LibraryEntry[] = [
    ...page.folders.map(folder => ({ kind: 'folder' as const, id: 'folder:' + folder.prefix, name: folder.name, folder })),
    ...page.files.map(file => ({ kind: 'file' as const, id: 'file:' + file.key, name: file.name, file, document: registered.get(file.key) })),
  ];
  const query = normalized(filters.search.trim());
  return entries.filter(entry => {
    if (query && !normalized(entry.name).includes(query)) return false;
    if (filters.kind !== 'all' && entry.kind !== filters.kind) return false;
    if (entry.kind === 'folder') return filters.review === 'all' && filters.ingestion === 'all';
    if (filters.review !== 'all' && (entry.document?.review_status ?? 'draft') !== filters.review) return false;
    return filters.ingestion === 'all' || (entry.document?.status ?? 'not_run') === filters.ingestion;
  }).sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    if (a.kind === 'file' && b.kind === 'file') {
      const difference = filters.sort === 'size' ? b.file.size - a.file.size
        : filters.sort === 'updated' ? Date.parse(b.file.lastModified) - Date.parse(a.file.lastModified) : 0;
      if (difference) return difference;
    }
    return a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' });
  });
}

export function libraryFileFormat(name: string): string { return name.includes('.') ? name.split('.').at(-1)!.toUpperCase() : 'FILE'; }
export function libraryDate(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
}
