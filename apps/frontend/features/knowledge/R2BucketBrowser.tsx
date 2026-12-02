'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Drawer, Input, Modal } from 'antd';
import { adminToken } from '@/features/admin-auth/admin-session';
import { AdminIcon } from '@/features/admin/AdminIcon';
import { useAdminAccess } from '@/features/admin/AdminShell';
import type { R2BrowserPage, R2File, R2Folder, R2Space } from './r2-browser-types';
import { formatFileSize } from './file-policy';
import styles from './r2-browser.module.css';

async function readFolder(prefix: string, signal: AbortSignal, cursor?: string, space: R2Space = 'knowledge'): Promise<R2BrowserPage> {
  const token = adminToken();
  if (!token) throw new Error('Please sign in again to browse R2 storage.');
  const query = new URLSearchParams({ prefix, space });
  if (cursor) query.set('cursor', cursor);
  const response = await fetch(`/api/admin/r2/entries?${query}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'Unable to load this folder.');
  if (!Array.isArray(body.folders) || !Array.isArray(body.files) || body.prefix !== prefix) {
    throw new Error('The storage service returned an invalid folder listing.');
  }
  return body;
}

function dateLabel(value: string | null) {
  return value ? new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

export default function R2BucketBrowser({ space = 'knowledge' }: { space?: R2Space }) {
  const router = useRouter();
  const query = useSearchParams();
  const prefix = query.get('prefix') ?? '';
  const { can } = useAdminAccess();
  const basePath = space === 'heritage' ? '/admin/heritages/files' : '/admin/documents/files';
  const title = space === 'heritage' ? 'Tours di sản' : 'Document library';
  const canManage = space === 'heritage' ? can('heritage.read', 'heritage.manage') : can('knowledge.read', 'storage.read', 'storage.manage');
  const [data, setData] = useState<R2BrowserPage | null>(null);
  const [root, setRoot] = useState<R2BrowserPage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [selected, setSelected] = useState<R2File | null>(null);
  const [revision, setRevision] = useState(0);
  const [folderDialog, setFolderDialog] = useState<{ mode: 'create' | 'rename' | 'delete'; folder?: R2Folder } | null>(null);
  const [folderName, setFolderName] = useState('');
  const [folderError, setFolderError] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    setLoading(true); setError(''); setData(null); setSelected(null); setSearch('');
    void readFolder(prefix, request.signal, undefined, space).then(page => {
      if (request.signal.aborted) return;
      setData(page);
      if (prefix === '') setRoot(page);
    }).catch(error => {
      if (!request.signal.aborted) setError(error instanceof Error ? error.message : 'Unable to load folder.');
    }).finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [prefix, revision, space]);

  useEffect(() => {
    if (prefix === '' || root) return;
    const request = new AbortController();
    void readFolder('', request.signal, undefined, space).then(page => { if (!request.signal.aborted) setRoot(page); }).catch(() => {});
    return () => request.abort();
  }, [prefix, root, space]);

  function openFolder(value: string) {
    router.push(basePath + (value ? '?' + new URLSearchParams({ prefix: value }) : ''));
  }
  async function loadMore() {
    if (!data?.nextCursor || loading) return;
    const request = new AbortController();
    controller.current?.abort(); controller.current = request;
    setLoading(true); setError('');
    try {
      const next = await readFolder(prefix, request.signal, data.nextCursor, space);
      if (request.signal.aborted) return;
      setData(previous => previous ? { ...next,
        folders: Array.from(new Map([...previous.folders, ...next.folders].map(folder => [folder.prefix, folder])).values()),
        files: Array.from(new Map([...previous.files, ...next.files].map(file => [file.key, file])).values()),
      } : next);
    } catch (error) {
      if (!request.signal.aborted) setError(error instanceof Error ? error.message : 'Unable to load more entries.');
    } finally { if (!request.signal.aborted) setLoading(false); }
  }
  useEffect(() => () => controller.current?.abort(), []);
  // Abort pagination as soon as navigation changes, as well as the initial request.
  useEffect(() => () => controller.current?.abort(), [prefix]);

  function editFolder(mode: 'create' | 'rename' | 'delete', folder?: R2Folder) {
    setFolderDialog({ mode, folder }); setFolderName(mode === 'rename' ? folder?.name ?? '' : ''); setFolderError('');
  }
  async function saveFolder() {
    if (!folderDialog || !canManage || saving) return;
    setSaving(true); setFolderError('');
    try {
      const token = adminToken();
      if (!token) throw new Error('Please sign in again before changing folders.');
      const response = await fetch('/api/admin/r2/folders', {
        method: folderDialog.mode === 'create' ? 'POST' : folderDialog.mode === 'rename' ? 'PATCH' : 'DELETE',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ space, parent: prefix, prefix: folderDialog.folder?.prefix, name: folderName }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Folder operation failed.');
      setNotice(folderDialog.mode === 'create' ? 'Folder created on R2.' : folderDialog.mode === 'rename' ? 'Folder renamed on R2.' : 'Empty folder deleted from R2.');
      setFolderDialog(null); setRoot(null); setRevision(value => value + 1);
    } catch (error) { setFolderError(error instanceof Error ? error.message : 'Unable to update folder.'); }
    finally { setSaving(false); }
  }

  const needle = search.trim().toLocaleLowerCase();
  const folders = (data?.folders ?? []).filter(folder => folder.name.toLocaleLowerCase().includes(needle));
  const files = (data?.files ?? []).filter(file => file.name.toLocaleLowerCase().includes(needle));
  const parts = prefix.split('/').filter(Boolean);
  const bucket = data?.bucket ?? root?.bucket ?? (space === 'heritage' ? 'Heritage bucket' : 'Knowledge bucket');
  const entriesLoaded = (data?.folders.length ?? 0) + (data?.files.length ?? 0);

  return <section className={styles.page} aria-label={title} aria-busy={loading}>
    <header className={styles.header}><div><span className={styles.eyebrow}>{space === 'heritage' ? 'HERITAGE TOUR ASSETS' : 'KNOWLEDGE FILES & FOLDERS'}</span><h1>{title}</h1><p>{space === 'heritage' ? 'Browse and organize the original tour resources in your Heritage R2 bucket.' : 'Browse and organize the real documents and folders in your Knowledge R2 bucket.'}</p></div>
      <div className={styles.actions}><Link className={styles.button} href={space === 'heritage' ? '/admin/heritages/manage' : '/admin/documents/library'}><AdminIcon name={space === 'heritage' ? 'heritage' : 'document'} size={16} />{space === 'heritage' ? 'Tours & scene editor' : 'Document workflows'}</Link>{canManage && <button type="button" className={`${styles.button} ${styles.primary}`} disabled={loading || !data} onClick={() => editFolder('create')}><AdminIcon name="plus" size={16} />New folder</button>}<button type="button" className={styles.button} disabled={loading || saving} onClick={() => { setRoot(null); setRevision(value => value + 1); }}><AdminIcon name="refresh" size={16} />Refresh</button></div>
    </header>
    <div className={styles.bucketBar}><span className={styles.bucketIcon}><AdminIcon name={space === 'heritage' ? 'heritage' : 'storage'} size={24} /></span><div><strong>{bucket}</strong><p>Cloudflare R2 · {space === 'heritage' ? 'Heritage resources' : 'Knowledge documents'}</p></div><span className={styles.readOnly}>{canManage ? 'Folder management' : 'Read access'}</span></div>
    {notice && <div className={styles.notice} role="status">{notice}</div>}
    <div className={styles.layout}>
      <aside className={styles.tree} aria-label="Bucket folders"><span className={styles.treeLabel}>BUCKET EXPLORER</span>
        <button type="button" className={styles.treeButton} aria-current={prefix === '' ? 'location' : undefined} onClick={() => openFolder('')}><AdminIcon name="storage" size={17} /><span>{bucket}</span></button>
        {(root?.folders ?? []).map(folder => <div key={folder.prefix}><button type="button" className={styles.treeButton} aria-current={prefix.startsWith(folder.prefix) ? 'location' : undefined} onClick={() => openFolder(folder.prefix)}><AdminIcon name="folder" size={17} /><span>{folder.name}</span></button>
          {prefix.startsWith(folder.prefix) && parts.slice(1).map((part, index) => <button type="button" key={index} className={`${styles.treeButton} ${styles.treeChild}`} onClick={() => openFolder(parts.slice(0, index + 2).join('/') + '/')}><AdminIcon name="chevron" size={13} /><span>{part}</span></button>)}
        </div>)}
        <p className={styles.treeNote}>Select a folder to see its contents. All entries are read from R2.</p>
      </aside>
      <div className={styles.contents}>
        <nav className={styles.breadcrumbs} aria-label="Storage path"><button type="button" onClick={() => openFolder('')}><AdminIcon name="storage" size={14} />{bucket}</button>{parts.map((part, index) => <span key={index}><AdminIcon name="chevron" size={12} /><button type="button" onClick={() => openFolder(parts.slice(0, index + 1).join('/') + '/')} aria-current={index === parts.length - 1 ? 'location' : undefined}>{part}</button></span>)}</nav>
        <div className={styles.toolbar}><label className={styles.search}><AdminIcon name="search" size={17} /><input type="search" aria-label="Search this folder" placeholder="Search this folder…" value={search} onChange={event => setSearch(event.target.value)} /></label>
          <div className={styles.viewToggle} aria-label="View options"><button type="button" aria-pressed={view === 'grid'} aria-label="Grid view" onClick={() => setView('grid')}><AdminIcon name="dashboard" size={17} /></button><button type="button" aria-pressed={view === 'list'} aria-label="List view" onClick={() => setView('list')}><AdminIcon name="review" size={17} /></button></div>
        </div>
        {error && <div className={styles.error} role="alert"><AdminIcon name="alert" size={18} /><div>{error}<button type="button" onClick={() => setRevision(value => value + 1)}>Try again</button></div></div>}
        {!data && loading && <div className={styles.empty} role="status">Loading folders from R2…</div>}
        {data && <>
          <div className={styles.counts}>{data.folders.length} folders · {data.files.length} files loaded{data.nextCursor ? ' · More entries available' : ''}</div>
          {view === 'grid' ? <>
            {folders.length > 0 && <div className={styles.folderGrid}>{folders.map(folder => <div className={styles.folderCard} key={folder.prefix}><button type="button" className={styles.folderOpen} title={folder.prefix} onClick={() => openFolder(folder.prefix)}><span className={styles.folderIcon}><AdminIcon name="folder" size={28} /></span><strong>{folder.name}</strong><span>Folder<AdminIcon name="chevron" size={14} /></span></button>{canManage && <div className={styles.folderActions}><button type="button" onClick={() => editFolder('rename', folder)} aria-label={`Rename folder ${folder.name}`}>Rename</button><button type="button" onClick={() => editFolder('delete', folder)} aria-label={`Delete folder ${folder.name}`}>Delete</button></div>}</div>)}</div>}
            {files.length > 0 && <div className={styles.fileGrid}>{files.map(file => <button type="button" key={file.key} title={file.name} className={styles.fileCard} onClick={() => setSelected(file)}><AdminIcon name="document" size={25} /><strong>{file.name}</strong><span>{formatFileSize(file.size)}</span></button>)}</div>}
          </> : <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>Name</th><th>Type</th><th>Size</th><th>Last modified</th>{canManage && <th>Actions</th>}</tr></thead><tbody>
            {folders.map(folder => <tr key={folder.prefix}><td><button type="button" onClick={() => openFolder(folder.prefix)}><AdminIcon name="folder" size={18} />{folder.name}</button></td><td>Folder</td><td>—</td><td>—</td>{canManage && <td><div className={styles.folderActions}><button type="button" onClick={() => editFolder('rename', folder)}>Rename</button><button type="button" onClick={() => editFolder('delete', folder)}>Delete</button></div></td>}</tr>)}
            {files.map(file => <tr key={file.key}><td><button type="button" onClick={() => setSelected(file)}><AdminIcon name="document" size={18} />{file.name}</button></td><td>{file.name.includes('.') ? file.name.split('.').pop()?.toUpperCase() : 'File'}</td><td>{formatFileSize(file.size)}</td><td>{dateLabel(file.updatedAt)}</td>{canManage && <td>—</td>}</tr>)}
          </tbody></table></div>}
          {!folders.length && !files.length && <div className={styles.empty}><AdminIcon name="folder" size={32} /><h2>{needle ? 'No matching entries' : 'This folder is empty'}</h2><p>{needle ? 'Try a different filename or folder name.' : 'No objects were returned for this folder.'}</p></div>}
          <footer className={styles.footer}><span>{entriesLoaded} entries loaded · {prefix || '/'}</span>{data.nextCursor && <button type="button" className={styles.button} disabled={loading} onClick={() => void loadMore()}>{loading ? 'Loading…' : 'Load more'}</button>}</footer>
        </>}
        <Drawer title="File details" open={selected !== null} onClose={() => setSelected(null)} width="min(420px, 100vw)">
          {selected && <article className={styles.fileDetails} aria-label="Selected file details"><dl><div><dt>Name</dt><dd>{selected.name}</dd></div><div><dt>Object key</dt><dd>{selected.key}</dd></div><div><dt>Size</dt><dd>{formatFileSize(selected.size)}</dd></div><div><dt>Last modified</dt><dd>{dateLabel(selected.updatedAt)}</dd></div></dl></article>}
        </Drawer>
        <Modal title={folderDialog?.mode === 'create' ? 'New folder' : folderDialog?.mode === 'rename' ? 'Rename folder' : 'Delete empty folder'} open={folderDialog !== null}
          onCancel={() => { if (!saving) setFolderDialog(null); }} onOk={() => void saveFolder()} confirmLoading={saving} closable={!saving} maskClosable={!saving}
          okText={folderDialog?.mode === 'delete' ? 'Delete folder' : 'Save folder'} okButtonProps={{ danger: folderDialog?.mode === 'delete', disabled: folderDialog?.mode === 'delete' ? folderName !== folderDialog.folder?.name : !folderName.trim() }} cancelButtonProps={{ disabled: saving }}>
          <p className={styles.dialogNote}>{folderDialog?.mode === 'create' ? `Create in ${bucket}/${prefix}` : `Selected: ${folderDialog?.folder?.prefix}`}</p>
          {folderDialog?.mode === 'delete' ? <p className={styles.dialogNote}>Only empty folders can be deleted. Type <strong>{folderDialog.folder?.name}</strong> to confirm.</p> : folderDialog?.mode === 'rename' && <p className={styles.dialogNote}>Only empty folders can be renamed. Folders with files or subfolders will be protected.</p>}
          <label className={styles.dialogLabel} htmlFor="r2-folder-name">{folderDialog?.mode === 'delete' ? 'Confirm folder name' : 'Folder name'}</label>
          <Input id="r2-folder-name" autoFocus value={folderName} disabled={saving} onChange={event => setFolderName(event.target.value)} onPressEnter={() => { if (folderDialog?.mode !== 'delete' && folderName.trim()) void saveFolder(); }} />
          {folderError && <div className={styles.error} role="alert">{folderError}</div>}
        </Modal>
      </div>
    </div>
  </section>;
}
