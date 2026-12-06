'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Alert, App, Badge, Breadcrumb, Button, Dropdown, Empty, Input, Pagination, Segmented, Select, Skeleton, Table, Tag, Tooltip, Drawer, type InputRef, type MenuProps, type TableColumnsType } from 'antd';
import { ArrowUp, ArrowUpRight, Database, Download, Ellipsis, FileText, Folder, FolderOpen, FolderPlus, HardDrive, Info, LayoutGrid, List, RefreshCw, Search, SlidersHorizontal, Upload } from 'lucide-react';
import { useAdminAccess } from '@/features/admin/AdminShell';
import { knowledgeError } from '@/services/knowledge.service';
import { CreateFolderDialog, DeleteFileDialog, ManageFolderDialog } from './FileDialogs';
import { UploadDocumentsModal } from './UploadModal';
import { breadcrumbParts, documentHref, libraryHref } from './folder-state';
import { formatFileSize } from './file-policy';
import { useKnowledge } from './KnowledgeProvider';
import { downloadKnowledgeFile } from './knowledge-actions';
import { useKnowledgeFolder } from './useKnowledgeFolder';
import { useDocumentStates } from './useDocumentStates';
import { LibraryFolderTree } from './LibraryFolderTree';
import { LibraryPreviewDrawer } from './LibraryPreviewDrawer';
import { libraryDate, libraryEntries, libraryFileFormat, type LibraryEntry, type LibraryFilters, type LibrarySort } from './library-view';
import type { KnowledgeFile, KnowledgeFolder } from './types';
import styles from './library-workspace.module.css';

const initialFilters: LibraryFilters = { search: '', kind: 'all', review: 'all', ingestion: 'all', sort: 'name' };
const reviewLabels: Record<string, string> = { draft: 'Draft', pending_review: 'Pending review', approved: 'Approved', changes_requested: 'Changes requested' };

export function DocumentLibrary() {
  const { can } = useAdminAccess(), { message } = App.useApp();
  const query = useSearchParams(), router = useRouter(), { root } = useKnowledge();
  const listing = useKnowledgeFolder(query.has('prefix') ? query.get('prefix')! : undefined);
  const [filters, setFilters] = useState<LibraryFilters>(initialFilters), [view, setView] = useState<'list' | 'grid'>('list');
  const [page, setPage] = useState(1), [showFilters, setShowFilters] = useState(false), [treeOpen, setTreeOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false), [uploadOpen, setUploadOpen] = useState(false);
  const [selected, setSelected] = useState<KnowledgeFile | null>(null), [deleting, setDeleting] = useState<KnowledgeFile | null>(null);
  const [folderAction, setFolderAction] = useState<{ folder: KnowledgeFolder; mode: 'rename' | 'delete' } | null>(null);
  const searchInput = useRef<InputRef>(null);
  const indexing = useDocumentStates((listing.page?.files ?? []).map(file => file.key), listing.page);
  useEffect(() => { setFilters(initialFilters); setPage(1); setSelected(null); setTreeOpen(false); }, [listing.prefix]);
  useEffect(() => { if (query.get('focus') === 'search') searchInput.current?.focus(); }, [query]);
  const entries = useMemo(() => libraryEntries(listing.page, indexing.documents, filters), [listing.page, indexing.documents, filters]);
  const pageSize = view === 'grid' ? 12 : 15, currentPage = Math.min(page, Math.max(1, Math.ceil(entries.length / pageSize)));
  const visible = entries.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const folderParts = breadcrumbParts(root, listing.prefix), currentFolder = folderParts.at(-1)?.label ?? 'All documents';
  const totalBytes = (listing.page?.files ?? []).reduce((sum, file) => sum + file.size, 0);
  const filtered = filters.search.trim() !== '' || filters.kind !== 'all' || filters.review !== 'all' || filters.ingestion !== 'all';
  const writable = can('knowledge.upload', 'storage.manage'), canDelete = can('knowledge.delete', 'storage.manage');
  const update = (change: Partial<LibraryFilters>) => { setFilters(previous => ({ ...previous, ...change })); setPage(1); };
  const navigate = (prefix: string) => { router.push(libraryHref(prefix)); setTreeOpen(false); };
  function open(entry: LibraryEntry) { if (entry.kind === 'folder') navigate(entry.folder.prefix); else setSelected(entry.file); }
  async function download(file: KnowledgeFile) { try { await downloadKnowledgeFile(file.key); } catch (failure) { void message.error(knowledgeError(failure)); } }
  function menu(entry: LibraryEntry): MenuProps['items'] {
    if (entry.kind === 'folder') return [
      { key: 'open', label: 'Open folder', icon: <FolderOpen size={15} />, onClick: () => navigate(entry.folder.prefix) },
      { type: 'divider' },
      { key: 'rename', label: 'Rename empty folder', disabled: !can('storage.manage'), onClick: () => setFolderAction({ folder: entry.folder, mode: 'rename' }) },
      { key: 'delete', label: 'Delete empty folder', danger: true, disabled: !can('storage.manage'), onClick: () => setFolderAction({ folder: entry.folder, mode: 'delete' }) },
    ];
    return [
      { key: 'preview', label: 'Preview & edit', icon: <FileText size={15} />, onClick: () => setSelected(entry.file) },
      { key: 'details', label: 'Full details', icon: <ArrowUpRight size={15} />, onClick: () => router.push(documentHref('details', entry.file.key)) },
      { key: 'download', label: 'Download', icon: <Download size={15} />, onClick: () => void download(entry.file) },
      { key: 'metadata', label: 'Edit metadata', onClick: () => router.push(documentHref('metadata', entry.file.key)) },
      { type: 'divider' }, { key: 'delete', label: 'Delete file', danger: true, disabled: !canDelete, onClick: () => setDeleting(entry.file) },
    ];
  }
  const entryIcon = (entry: LibraryEntry) => <span className={`${styles.entryIcon} ${entry.kind === 'folder' ? styles.folderIcon : ''}`}>{entry.kind === 'folder' ? <Folder size={20} /> : <FileText size={19} />}</span>;
  const actions = (entry: LibraryEntry) => <div className={styles.actions} onClick={event => event.stopPropagation()}>
    <Dropdown menu={{ items: menu(entry) }} trigger={['click']}><Button type="text" size="small" icon={<Ellipsis size={18} />} aria-label={`Actions for ${entry.name}`} /></Dropdown>
  </div>;
  function status(entry: LibraryEntry) {
    if (entry.kind === 'folder') return <span className={styles.muted}>—</span>;
    if (indexing.error) return <Tag bordered={false}>Status unavailable</Tag>;
    if (indexing.loading) return <span className={styles.muted}>Checking…</span>;
    if (!entry.document) return <Tag bordered={false}>Not registered</Tag>;
    return <div className={styles.status}>
      <Tag bordered={false} color={entry.document.review_status === 'approved' ? 'success' : entry.document.review_status === 'changes_requested' ? 'warning' : 'default'}>{reviewLabels[entry.document.review_status ?? 'draft'] ?? entry.document.review_status}</Tag>
      <span className={styles.muted}>{entry.document.status === 'uploaded' ? 'Ready for ingestion' : entry.document.status}</span>
    </div>;
  }
  const fileColumns: TableColumnsType<LibraryEntry> = listing.page?.files.length && filters.kind !== 'folder' ? [
    { title: 'Size', key: 'size', width: 90, responsive: ['md'], render: (_, entry) => entry.kind === 'file' ? formatFileSize(entry.file.size) : <span className={styles.muted}>—</span> },
    { title: 'Modified (UTC)', key: 'modified', width: 156, responsive: ['lg'], render: (_, entry) => entry.kind === 'file' ? <span className={styles.muted}>{libraryDate(entry.file.lastModified)}</span> : <span className={styles.muted}>—</span> },
    { title: 'Status', key: 'status', width: 146, responsive: ['xl'], render: (_, entry) => status(entry) },
  ] : [];
  const columns: TableColumnsType<LibraryEntry> = [
    { title: 'Name', key: 'name', ellipsis: true, render: (_, entry) => <div className={styles.identity}>{entryIcon(entry)}<div className={styles.entryText}>
      <Tooltip title={entry.name} placement="topLeft"><button type="button" className={styles.name} onClick={event => { event.stopPropagation(); open(entry); }}>{entry.name}</button></Tooltip>
      <div className={styles.subtext}>{entry.kind === 'folder' ? 'Folder' : `${libraryFileFormat(entry.name)} document · ${formatFileSize(entry.file.size)}`}</div>
    </div></div> },
    ...fileColumns,
    { title: '', key: 'actions', width: 48, render: (_, entry) => actions(entry) },
  ];
  const empty = <div className={styles.empty}><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<>
    <strong>{filtered ? 'No matching items' : 'This folder is empty'}</strong><p>{filtered ? 'Try a different name or clear your filters. Search covers the items loaded in this folder.' : 'Upload a document or create a folder to keep your knowledge organized.'}</p>
  </>}>
    {filtered ? <Button onClick={() => { setFilters(initialFilters); setPage(1); }}>Clear filters</Button> : <Button type="primary" disabled={!writable} icon={<Upload size={15} />} onClick={() => setUploadOpen(true)}>Upload documents</Button>}
  </Empty></div>;

  return <section className={styles.page} aria-label="Document library">
    <header className={styles.header}><div>
      <div className={styles.eyebrow}><Database size={13} />Knowledge workspace</div>
      <h1>Document library</h1><p>Your documents, organized. Browse, upload and manage files in one place.</p>
      <div className={styles.connection}><Badge status={listing.error ? 'error' : listing.page ? 'success' : 'processing'} text={listing.error ? 'Connection unavailable' : listing.page ? 'Connected to R2' : 'Connecting…'} />
        {listing.page && <code>{listing.page.bucket}</code>}<span>Private storage</span></div>
    </div><div className={styles.headerActions}>
      <Button icon={<FolderPlus size={16} />} disabled={listing.loading || !can('storage.manage') || Boolean(listing.error)} onClick={() => setCreateOpen(true)}>Create folder</Button>
      <Button type="primary" icon={<Upload size={16} />} disabled={listing.loading || !writable || Boolean(listing.error)} onClick={() => setUploadOpen(true)}>Upload documents</Button>
    </div></header>
    <div className={styles.stats} aria-label="Loaded folder summary">
      {[
        { label: 'Folders in this location', value: listing.page?.folders.length, icon: <Folder size={21} />, style: styles.folderIcon },
        { label: 'Documents loaded', value: listing.page?.files.length, icon: <FileText size={21} />, style: '' },
        { label: 'Loaded file size', value: listing.page ? formatFileSize(totalBytes) : undefined, icon: <HardDrive size={21} />, style: styles.storageIcon },
      ].map(stat => <div className={styles.stat} key={stat.label}><span className={`${styles.statIcon} ${stat.style}`}>{stat.icon}</span>
        <div><div className={styles.statValue}>{stat.value ?? '—'}</div><div className={styles.statLabel}>{stat.label}</div></div></div>)}
    </div>
    <div className={styles.workspace}>
      <aside className={styles.sidebar}><LibraryFolderTree prefix={listing.prefix} onSelect={navigate} /></aside>
      <div className={styles.main}>
        <div className={styles.location}>
          <div className={styles.breadcrumbs}><Breadcrumb items={[
            { title: <a href={libraryHref(root)} onClick={event => { event.preventDefault(); navigate(root); }}><FolderOpen size={13} /> All documents</a> },
            ...folderParts.map(part => ({ title: <a href={libraryHref(part.prefix)} onClick={event => { event.preventDefault(); navigate(part.prefix); }}>{part.label}</a> })),
          ]} /></div>
          <div className={styles.actions}>
            <Button className={styles.mobileFolders} size="small" icon={<FolderOpen size={14} />} onClick={() => setTreeOpen(true)}>Folders</Button>
            {listing.prefix !== root && <Tooltip title="Go to parent folder"><Button size="small" type="text" aria-label="Go to parent folder" icon={<ArrowUp size={16} />} onClick={() => navigate(folderParts.length > 1 ? folderParts[folderParts.length - 2].prefix : root)} /></Tooltip>}
            <Tooltip title="Refresh this folder"><Button size="small" type="text" aria-label="Refresh this folder" icon={<RefreshCw size={15} />} loading={listing.loading} onClick={listing.refresh} /></Tooltip>
          </div>
        </div>
        <div className={styles.toolbar}>
          <Input ref={searchInput} className={styles.search} prefix={<Search size={15} color="#98a2b3" />} allowClear aria-label="Search this folder" placeholder="Search this folder…" value={filters.search} onChange={event => update({ search: event.target.value })} />
          <Button icon={<SlidersHorizontal size={15} />} aria-expanded={showFilters} onClick={() => setShowFilters(value => !value)} type={showFilters ? 'primary' : 'default'} ghost={showFilters}>Filters{filters.review !== 'all' || filters.ingestion !== 'all' ? ' •' : ''}</Button>
          <span className={styles.spacer} />
          <Segmented aria-label="View mode" value={view} options={[{ value: 'list', icon: <List size={16} />, title: 'List view', label: <span className={styles.visuallyHidden}>List view</span> }, { value: 'grid', icon: <LayoutGrid size={16} />, title: 'Grid view', label: <span className={styles.visuallyHidden}>Grid view</span> }]}
            onChange={value => { setView(value as 'list' | 'grid'); setPage(1); }} />
        </div>
        <div className={styles.filters}>
          <Segmented aria-label="Item type" value={filters.kind} options={[{ label: 'All items', value: 'all' }, { label: 'Documents', value: 'file' }, { label: 'Folders', value: 'folder' }]} onChange={value => update({ kind: value as LibraryFilters['kind'] })} />
          <span className={styles.spacer} /><Select aria-label="Sort items" size="small" value={filters.sort} onChange={(sort: LibrarySort) => update({ sort })} options={[{ value: 'name', label: 'Name A–Z' }, { value: 'updated', label: 'Recently modified' }, { value: 'size', label: 'Largest files' }]} popupMatchSelectWidth={false} />
        </div>
        {showFilters && <div className={styles.filters}>
          <Select aria-label="Filter by review status" className={styles.filter} value={filters.review} disabled={Boolean(indexing.error) || indexing.loading} onChange={review => update({ review })} options={[{ value: 'all', label: 'Review: All' }, ...Object.entries(reviewLabels).map(([value, label]) => ({ value, label }))]} />
          <Select aria-label="Filter by ingestion status" className={styles.filter} value={filters.ingestion} disabled={Boolean(indexing.error) || indexing.loading} onChange={ingestion => update({ ingestion })} options={[{ value: 'all', label: 'Ingestion: All' }, { value: 'not_run', label: 'Not registered' }, { value: 'uploaded', label: 'Ready for ingestion' }, { value: 'indexed', label: 'Indexed' }, { value: 'processing', label: 'Processing' }, { value: 'failed', label: 'Failed' }]} />
          {filtered && <Button type="link" size="small" onClick={() => { setFilters(initialFilters); setPage(1); }}>Clear filters</Button>}
        </div>}
        <div className={styles.itemsNote}><span>{currentFolder} · {entries.length} {entries.length === 1 ? 'item' : 'items'}{filtered ? ' matching' : ' loaded'}</span><span>Click a file to preview</span></div>
        {Boolean(indexing.error) && <Alert className={styles.inlineAlert} type="warning" showIcon title="Review and ingestion status unavailable. Your R2 files are still accessible." />}
        {Boolean(listing.error) && <Alert className={styles.inlineAlert} type="error" showIcon title="Could not load this folder" description={knowledgeError(listing.error)} action={<Button size="small" onClick={listing.refresh}>Try again</Button>} />}
        {listing.loading ? <div className={styles.empty}><Skeleton active paragraph={{ rows: 5 }} /></div>
          : listing.error && !listing.page ? null : view === 'list' ? <Table<LibraryEntry> className={styles.table} rowKey="id" columns={columns} dataSource={visible} pagination={false} tableLayout="fixed" locale={{ emptyText: empty }}
            onRow={entry => ({ onClick: () => open(entry) })} />
          : visible.length ? <div className={styles.grid}>{visible.map(entry => <article className={styles.gridCard} key={entry.id}>
            <div className={styles.gridTop}>{entryIcon(entry)}{actions(entry)}</div>
            <Tooltip title={entry.name}><button type="button" className={styles.name} onClick={() => open(entry)}>{entry.name}</button></Tooltip>
            <div className={styles.subtext}>{entry.kind === 'folder' ? 'Folder' : `${libraryFileFormat(entry.name)} · ${formatFileSize(entry.file.size)}`}</div>
            {entry.kind === 'file' && <div className={styles.status}>{status(entry)}</div>}
          </article>)}</div> : empty}
        <div className={styles.footer}>
          <span>{!listing.page ? 'Items unavailable' : entries.length ? `${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, entries.length)} of ${entries.length} loaded items` : '0 items'}</span>
          {listing.page?.nextContinuationToken && <Button size="small" loading={listing.more} onClick={() => void listing.loadMore()}>Load more from R2</Button>}
          <Pagination size="small" current={currentPage} pageSize={pageSize} total={entries.length} onChange={setPage} showSizeChanger={false} hideOnSinglePage showLessItems />
        </div>
      </div>
    </div>
    <div className={styles.notice}><Info size={14} /><span>{listing.page?.nextContinuationToken ? 'More items are available. Load more to include them in search and filters. ' : ''}Files are stored privately in R2. Uploading does not publish a document to search.</span></div>
    <Drawer title="Browse folders" open={treeOpen} onClose={() => setTreeOpen(false)} size={310}><LibraryFolderTree prefix={listing.prefix} onSelect={navigate} /></Drawer>
    <LibraryPreviewDrawer file={selected} document={indexing.documents.find(document => document.object_key === selected?.key)} close={() => setSelected(null)} onDelete={setDeleting} onSaved={listing.refresh} />
    <CreateFolderDialog prefix={listing.prefix} open={createOpen} close={() => setCreateOpen(false)} created={listing.refresh} />
    <ManageFolderDialog folder={folderAction?.folder ?? null} mode={folderAction?.mode ?? 'rename'} close={() => setFolderAction(null)} saved={listing.refresh} />
    <UploadDocumentsModal prefix={listing.prefix} open={uploadOpen} onClose={() => { setUploadOpen(false); listing.refresh(); }} onViewUploaded={prefix => { setFilters(initialFilters); setPage(1); navigate(prefix); }} />
    <DeleteFileDialog file={deleting} close={() => setDeleting(null)} deleted={() => { setSelected(null); listing.refresh(); }} />
  </section>;
}
