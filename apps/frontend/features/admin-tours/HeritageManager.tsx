'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Alert, Button, ConfigProvider, Empty, Input, Modal, Pagination, Select, Spin, theme } from 'antd';
import { FileImageOutlined, ExclamationCircleOutlined } from '@ant-design/icons';
import HeritageEditor from './HeritageEditor';
import TourWorkspace from './TourWorkspace';
import { blankHeritage, modelsReady, type Heritage } from './heritage-data';
import { listAdminHeritages, mapAdminHeritage } from './admin-tour-api';
import styles from './heritage-manager.module.css';

function Thumbnail({ record }: { record: Heritage }) {
  return <span className={styles.thumbnail}>{record.assets.card?.url ? <Image src={record.assets.card.url} alt={record.title} width={72} height={50} unoptimized /> : <FileImageOutlined aria-label="Sample thumbnail placeholder" />}</span>;
}

export default function HeritageManager() {
  return <ConfigProvider theme={{ inherit: false, algorithm: theme.defaultAlgorithm, cssVar: { prefix: 'admin-heritage' } }}><ManagerContent /></ConfigProvider>;
}

type View = 'list' | 'create' | 'edit' | 'workspace';
type ViewEntry = { owner: string; index: number; view: View; id?: string; tab?: 'general' | 'media' };

function ManagerContent() {
  const [records, setRecords] = useState<Heritage[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [view, setView] = useState<View>('list');
  const [current, setCurrent] = useState<Heritage | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('All');
  const [region, setRegion] = useState('All');
  const [model, setModel] = useState('All');
  const [grid, setGrid] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [remove, setRemove] = useState<Heritage | null>(null);
  const [preview, setPreview] = useState<Heritage | null>(null);
  const [notice, setNotice] = useState('Mock library · Changes last for this page session only.');
  const [initialTab, setInitialTab] = useState<'general' | 'media'>('general');
  const urls = useRef(new Set<string>());
  const heading = useRef<HTMLHeadingElement>(null);
  const recordsRef = useRef(records);
  recordsRef.current = records;
  const unsaved = useRef(false);
  const entry = useRef<ViewEntry>({ owner: '', index: 0, view: 'list' });
  useEffect(() => {
    entry.current = { owner: crypto.randomUUID(), index: 0, view: 'list' };
    window.history.replaceState({ ...window.history.state, heritageView: entry.current }, '');
    let restoring = false;
    function restoreView(event: PopStateEvent) {
      const target: ViewEntry | undefined = event.state?.heritageView;
      if (!target || target.owner !== entry.current.owner) return;
      // This is an in-page view transition; leave Next's route history untouched.
      event.stopImmediatePropagation();
      if (restoring) { restoring = false; return; }
      if (unsaved.current && !window.confirm('Discard unsaved changes and leave this view?')) {
        restoring = true;
        window.history.go(entry.current.index - target.index);
        return;
      }
      unsaved.current = false;
      entry.current = target;
      const record = recordsRef.current.find(item => item.id === target.id);
      setCurrent(target.view === 'create' ? blankHeritage() : record || null);
      setInitialTab(target.tab || 'general');
      setView(target.view === 'list' || target.view === 'create' || record ? target.view : 'list');
    }
    window.addEventListener('popstate', restoreView, true);
    return () => window.removeEventListener('popstate', restoreView, true);
  }, []);
  useEffect(() => { const owned = urls.current; return () => owned.forEach(url => URL.revokeObjectURL(url)); }, []);
  useEffect(() => { if (view === 'list') heading.current?.focus(); window.scrollTo({ top: 0 }); }, [view]);
  useEffect(() => {
    const controller = new AbortController();
    listAdminHeritages(controller.signal).then(items => {
      setRecords(items.map(mapAdminHeritage));
      setListError('');
    }).catch(error => {
      if (!controller.signal.aborted) setListError(error instanceof Error ? error.message : 'Unable to load heritage records.');
    }).finally(() => { if (!controller.signal.aborted) setListLoading(false); });
    return () => controller.abort();
  }, []);
  const filtered = records.filter(item => (status === 'All' || item.status === status) && (region === 'All' || item.region === region) && (model === 'All' || (model === 'Ready' ? modelsReady(item) : !modelsReady(item))) && (item.title + ' ' + item.slug + ' ' + item.region).toLowerCase().includes(query.trim().toLowerCase()));
  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const visible = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  function open(record: Heritage, mode: 'create' | 'edit' | 'workspace', tab: 'general' | 'media' = 'general') {
    entry.current = { ...entry.current, index: entry.current.index + 1, view: mode, id: record.id, tab };
    window.history.pushState({ ...window.history.state, heritageView: entry.current }, '');
    unsaved.current = false; setCurrent(record); setInitialTab(tab); setView(mode);
  }
  function backToList() { unsaved.current = false; window.history.back(); }
  function update(record: Heritage) {
    setRecords(items => items.some(item => item.id === record.id) ? items.map(item => item.id === record.id ? record : item) : [...items, record]); setCurrent(record);
    if (view === 'create') {
      entry.current = { ...entry.current, view: 'edit', id: record.id };
      window.history.replaceState({ ...window.history.state, heritageView: entry.current }, '');
      setView('edit');
    }
  }
  function resetFilters() { setQuery(''); setStatus('All'); setRegion('All'); setModel('All'); setPage(1); }
  const actions = (item: Heritage) => <div className={styles.rowActions}><Button onClick={() => open(item, 'edit')}>Edit Info</Button><Button onClick={() => open(item, 'workspace')}>Open Tour Workspace</Button><Button onClick={() => setPreview(item)}>Preview</Button><Button danger onClick={() => setRemove(item)}>Delete</Button></div>;

  if ((view === 'create' || view === 'edit') && current) return <HeritageEditor initial={current} existing={records} onSave={update} onBack={backToList} onDirtyChange={value => { unsaved.current = value; }} registerUrl={url => urls.current.add(url)} initialTab={initialTab} />;
  if (view === 'workspace' && current) return <TourWorkspace apiMode heritage={{ id: current.id, title: current.title, scenes: current.scenes }} onBack={backToList} onDirtyChange={value => { unsaved.current = value; }} onScenesChange={scenes => update({ ...current, scenes, sceneCount: scenes.length })} registerUrl={url => urls.current.add(url)} />;

  return <div className={styles.manager} lang="en">
    <header className={styles.header}><div><p>HERITAGE LIBRARY</p><h1 ref={heading} tabIndex={-1}>Vietnamese Heritage</h1><p>Manage heritage information, scenes and 3D models.</p></div><Button className={styles.primary} onClick={() => open(blankHeritage(), 'create')}>+ Create Heritage</Button></header>
    <div className={styles.kpis}>{[
      ['Total heritage', records.length, 'In the mock library'],
      ['Published', records.filter(item => item.status === 'Published').length, 'Available in this sample'],
      ['Scenes', records.reduce((sum, item) => sum + (item.sceneCount ?? item.scenes.length), 0), 'Across all heritage'],
      ['Models needing attention', records.filter(item => !modelsReady(item)).length, 'Missing or requiring review'],
    ].map(([label, value, caption]) => <section className={styles.panel} key={label}><p>{label}</p><strong className={styles.kpiValue}>{value}</strong><p>{caption}</p></section>)}</div>
    <section className={styles.panel} aria-label="Heritage filters">
      <div className={styles.statusTabs} aria-label="Publication status">{['All', 'Draft', 'Pending Review', 'Published'].map(value => <Button key={value} aria-pressed={status === value} className={status === value ? styles.filterActive : undefined} onClick={() => { setStatus(value); setPage(1); }}>{value} {value === 'All' ? records.length : records.filter(item => item.status === value).length}</Button>)}</div>
      <p>Search and filter the heritage library</p>
      <div className={styles.filters}><label>Search<Input aria-label="Search heritage" placeholder="Search by title, slug or region" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} allowClear /></label><label>Region<Select aria-label="Region filter" value={region} onChange={value => { setRegion(value); setPage(1); }} options={['All', 'Northern', 'Central', 'Southern'].map(value => ({value, label: value === 'All' ? 'All regions' : value}))} /></label><label>3D model<Select aria-label="Model filter" value={model} onChange={value => { setModel(value); setPage(1); }} options={['All', 'Ready', 'Needs attention'].map(value => ({value, label: value === 'All' ? 'All models' : value}))} /></label><div className={styles.actions}><Button aria-pressed={!grid} className={!grid ? styles.primary : undefined} onClick={() => setGrid(false)}>Table</Button><Button aria-pressed={grid} className={grid ? styles.primary : undefined} onClick={() => setGrid(true)}>Grid</Button></div></div>
    </section>
    <section className={styles.library}><div className={styles.libraryHeading}><h2>Heritage list</h2><p>{filtered.length} matching results · Live API</p></div>
      {listError && <Alert type="error" showIcon title="Unable to load heritage records" description={listError} action={<Button onClick={() => { setListLoading(true); setListError(''); listAdminHeritages().then(items => setRecords(items.map(mapAdminHeritage))).catch(error => setListError(error instanceof Error ? error.message : 'Unable to load heritage records.')).finally(() => setListLoading(false)); }}>Retry</Button>} />}
      {listLoading ? <div className={styles.empty}><Spin /><p>Loading heritage records…</p></div> : !listError && !filtered.length ? <div className={styles.empty}><Empty description={<><h2>No heritage found</h2><p>No results for “{query || 'the selected filters'}”.</p><p>Try another keyword or reset your filters.</p></>} /><Button className={styles.primary} onClick={resetFilters}>Reset search & filters</Button></div> : !listError && grid ? <div className={styles.grid}>{visible.map(item => <article className={styles.panel} key={item.id}><Thumbnail record={item} /><h3>{item.title}</h3><p>{item.slug}</p><p>{item.region} · {item.sceneCount ?? item.scenes.length} scenes · {item.status}</p>{actions(item)}</article>)}</div> : !listError && <div className={styles.tableScroll}><table className={styles.table}><thead><tr>{['Heritage / Slug', 'Region', 'Scenes', '3D models', 'Status', 'Updated', 'Actions'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{visible.map(item => <tr key={item.id}><td><div className={styles.identity}><Thumbnail record={item} /><button className={styles.identityLink} type="button" onClick={() => open(item, 'edit', 'general')} aria-label={'Open general information for ' + item.title}><strong>{item.title}</strong><p>{item.slug}</p></button></div></td><td>{item.region}</td><td>{item.sceneCount ?? item.scenes.length} scenes</td><td><button className={styles.modelLink} type="button" onClick={() => open(item, 'edit', 'media')}>Exterior {item.assets.exterior?.status === 'ready' ? '✓' : item.assets.exterior?.status === 'error' ? 'Review' : 'Missing'}<br />Interior {item.assets.interior?.status === 'ready' ? '✓' : 'Missing'} · GLB</button></td><td><span className={item.status === 'Published' ? styles.successBadge : item.status === 'Pending Review' ? styles.warningBadge : styles.badge}>{item.status}</span></td><td>{item.updated}</td><td>{actions(item)}</td></tr>)}</tbody></table></div>}
      <footer className={styles.listFooter}><p>Showing {filtered.length ? (safePage - 1) * pageSize + 1 : 0}–{Math.min(safePage * pageSize, filtered.length)} of {filtered.length} heritage</p><Pagination current={safePage} pageSize={pageSize} total={filtered.length} showSizeChanger pageSizeOptions={[5, 10, 20]} onChange={(next, size) => { setPage(size !== pageSize ? 1 : next); setPageSize(size); }} /></footer>
    </section>
    <p className={styles.notice} role="status">{notice}</p>
    <Modal open={remove !== null} title={<><ExclamationCircleOutlined /> Delete this heritage?</>} okText="Delete heritage" cancelText="Cancel" okButtonProps={{danger: true}} onCancel={() => setRemove(null)} onOk={() => { if (!remove) return; setRecords(items => items.filter(item => item.id !== remove.id)); setNotice(remove.title + ' and its mock tour were deleted.'); setRemove(null); }}>
      <p>You are about to delete “{remove?.title}” from this mock library.</p><p>This action cannot be undone within this page session.</p>{remove && <div className={styles.softPanel}><div className={styles.identity}><Thumbnail record={remove} /><div><strong>{remove.title}</strong><p>{remove.slug} · {remove.status}</p></div></div></div>}<Alert type="error" title={(remove?.scenes.length || 0) + ' scenes will be removed with this heritage'} description="Includes the mock tour configuration and its scene links. No backend data is affected." />
    </Modal>
    <Modal open={preview !== null} title={preview?.title || 'Heritage preview'} onCancel={() => setPreview(null)} footer={<Button onClick={() => setPreview(null)}>Close</Button>}><p>{preview?.headline}</p><p>{preview?.description}</p><p>{preview?.region} · {preview?.status}</p><ol>{preview?.scenes.map(scene => <li key={scene.id}>{scene.title}</li>)}</ol><p>Mock content preview · 3D playback is not connected.</p></Modal>
  </div>;
}
