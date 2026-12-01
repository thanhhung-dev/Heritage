'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Drawer } from 'antd';
import { adminToken } from '@/features/admin-auth/admin-session';
import { AdminIcon } from '@/features/admin/AdminIcon';
import type { R2BrowserPage, R2File } from './r2-browser-types';
import { formatFileSize } from './file-policy';
import styles from './r2-browser.module.css';

async function readFolder(prefix: string, signal: AbortSignal, cursor?: string): Promise<R2BrowserPage> {
  const token = adminToken();
  if (!token) throw new Error('Please sign in again to browse R2 storage.');
  const query = new URLSearchParams({ prefix });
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

export default function R2BucketBrowser() {
  const router = useRouter();
  const query = useSearchParams();
  const prefix = query.get('prefix') ?? '';
  const [data, setData] = useState<R2BrowserPage | null>(null);
  const [root, setRoot] = useState<R2BrowserPage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [selected, setSelected] = useState<R2File | null>(null);
  const [revision, setRevision] = useState(0);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    setLoading(true); setError(''); setData(null); setSelected(null); setSearch('');
    void readFolder(prefix, request.signal).then(page => {
      if (request.signal.aborted) return;
      setData(page);
      if (prefix === '') setRoot(page);
    }).catch(error => {
      if (!request.signal.aborted) setError(error instanceof Error ? error.message : 'Unable to load folder.');
    }).finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [prefix, revision]);

  useEffect(() => {
    if (prefix === '' || root) return;
    const request = new AbortController();
    void readFolder('', request.signal).then(page => { if (!request.signal.aborted) setRoot(page); }).catch(() => {});
    return () => request.abort();
  }, [prefix, root]);

  function openFolder(value: string) {
    router.push('/admin/storage' + (value ? '?' + new URLSearchParams({ prefix: value }) : ''));
  }
  async function loadMore() {
    if (!data?.nextCursor || loading) return;
    const request = new AbortController();
    controller.current?.abort(); controller.current = request;
    setLoading(true); setError('');
    try {
      const next = await readFolder(prefix, request.signal, data.nextCursor);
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

  const needle = search.trim().toLocaleLowerCase();
  const folders = (data?.folders ?? []).filter(folder => folder.name.toLocaleLowerCase().includes(needle));
  const files = (data?.files ?? []).filter(file => file.name.toLocaleLowerCase().includes(needle));
  const parts = prefix.split('/').filter(Boolean);
  const bucket = data?.bucket ?? root?.bucket ?? 'Knowledge bucket';
  const entriesLoaded = (data?.folders.length ?? 0) + (data?.files.length ?? 0);

  return <section className={styles.page} aria-label="R2 storage browser" aria-busy={loading}>
    <header className={styles.header}><div><span className={styles.eyebrow}>ORIGINAL FILES & FOLDERS</span><h1>R2 storage</h1><p>Explore the complete folder structure of your knowledge bucket.</p></div>
      <div className={styles.actions}><Link className={styles.button} href="/admin/documents"><AdminIcon name="document" size={16} />Document library</Link><button type="button" className={styles.button} disabled={loading} onClick={() => { setRoot(null); setRevision(value => value + 1); }}><AdminIcon name="refresh" size={16} />Refresh</button></div>
    </header>
    <div className={styles.bucketBar}><span className={styles.bucketIcon}><AdminIcon name="storage" size={24} /></span><div><strong>{bucket}</strong><p>Cloudflare R2 · Original objects</p></div><span className={styles.readOnly}>Browse only</span></div>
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
            {folders.length > 0 && <div className={styles.folderGrid}>{folders.map(folder => <button type="button" className={styles.folderCard} key={folder.prefix} title={folder.prefix} onClick={() => openFolder(folder.prefix)}><span className={styles.folderIcon}><AdminIcon name="folder" size={28} /></span><strong>{folder.name}</strong><span>Folder<AdminIcon name="chevron" size={14} /></span></button>)}</div>}
            {files.length > 0 && <div className={styles.fileGrid}>{files.map(file => <button type="button" key={file.key} title={file.name} className={styles.fileCard} onClick={() => setSelected(file)}><AdminIcon name="document" size={25} /><strong>{file.name}</strong><span>{formatFileSize(file.size)}</span></button>)}</div>}
          </> : <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>Name</th><th>Type</th><th>Size</th><th>Last modified</th></tr></thead><tbody>
            {folders.map(folder => <tr key={folder.prefix}><td><button type="button" onClick={() => openFolder(folder.prefix)}><AdminIcon name="folder" size={18} />{folder.name}</button></td><td>Folder</td><td>—</td><td>—</td></tr>)}
            {files.map(file => <tr key={file.key}><td><button type="button" onClick={() => setSelected(file)}><AdminIcon name="document" size={18} />{file.name}</button></td><td>{file.name.includes('.') ? file.name.split('.').pop()?.toUpperCase() : 'File'}</td><td>{formatFileSize(file.size)}</td><td>{dateLabel(file.updatedAt)}</td></tr>)}
          </tbody></table></div>}
          {!folders.length && !files.length && <div className={styles.empty}><AdminIcon name="folder" size={32} /><h2>{needle ? 'No matching entries' : 'This folder is empty'}</h2><p>{needle ? 'Try a different filename or folder name.' : 'No objects were returned for this folder.'}</p></div>}
          <footer className={styles.footer}><span>{entriesLoaded} entries loaded · {prefix || '/'}</span>{data.nextCursor && <button type="button" className={styles.button} disabled={loading} onClick={() => void loadMore()}>{loading ? 'Loading…' : 'Load more'}</button>}</footer>
        </>}
        <Drawer title="File details" open={selected !== null} onClose={() => setSelected(null)} width="min(420px, 100vw)">
          {selected && <article className={styles.fileDetails} aria-label="Selected file details"><dl><div><dt>Name</dt><dd>{selected.name}</dd></div><div><dt>Object key</dt><dd>{selected.key}</dd></div><div><dt>Size</dt><dd>{formatFileSize(selected.size)}</dd></div><div><dt>Last modified</dt><dd>{dateLabel(selected.updatedAt)}</dd></div></dl></article>}
        </Drawer>
      </div>
    </div>
  </section>;
}
