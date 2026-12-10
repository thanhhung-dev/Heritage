'use client';
import { useEffect, useState } from 'react';
import { Alert, Breadcrumb, Button, Input, Modal, Select, Space, Table, Tabs, type TableColumnsType } from 'antd';
import { Box, FolderOpen, Plus, RefreshCw } from 'lucide-react';
import { studioClient, type LibraryModelAsset, type StudioState } from '../heritages/studio-client';
import { heritageAdminClient } from '../heritages/client';
import type { StudioAssetPage, StudioAssetInspection, StudioModelPurpose } from '@/types/studio';
import { formatFileSize } from '@/features/knowledge/file-policy';

export type StudioPickerTarget = StudioModelPurpose | 'exterior' | 'interior';

interface Entry { key: string; name: string; kind: 'folder' | 'model'; size?: number }

const urlFilename = (url: string) => {
  try { return decodeURIComponent(url.split('/').pop() || url); } catch { return url.split('/').pop() || url; }
};

export default function StudioModelPicker({ sceneId, heritageId, heritageUpdatedAt, signature, open, close, selected, onBusyChange, initialPurpose = 'world' }: {
  sceneId: number; heritageId?: number; heritageUpdatedAt?: string | null; signature: string; open: boolean; close: () => void;
  selected: (state?: StudioState) => void; onBusyChange: (busy: boolean) => void;
  initialPurpose?: StudioPickerTarget;
}) {
  const [tab, setTab] = useState<'library' | 'r2'>('library');
  const [libraryScope, setLibraryScope] = useState<'heritage' | 'all'>('heritage');
  const [libraryItems, setLibraryItems] = useState<LibraryModelAsset[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState('');
  const [librarySearch, setLibrarySearch] = useState('');
  const [selectedLibraryId, setSelectedLibraryId] = useState<number>();
  const [newUrl, setNewUrl] = useState('');
  const [newFormat, setNewFormat] = useState<'glb' | 'splat' | 'sog'>('glb');

  const [prefix, setPrefix] = useState(''), [cursor, setCursor] = useState<string>();
  const [page, setPage] = useState<StudioAssetPage | null>(null), [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState('');
  const [selectedKey, setSelectedKey] = useState<string>(), [search, setSearch] = useState('');
  const [purpose, setPurpose] = useState<StudioPickerTarget>('world');
  const [inspection, setInspection] = useState<StudioAssetInspection | null>(null), [inspectionError, setInspectionError] = useState('');

  const isSharedTarget = purpose === 'exterior' || purpose === 'interior';
  const r2Purpose: StudioModelPurpose = purpose === 'camera_path' ? 'camera_path' : 'world';

  const assignToTarget = async (fileUrl: string, modelId?: number) => {
    if (isSharedTarget) {
      if (!heritageId) throw new Error('Heritage ID is required to assign a shared model.');
      const field = purpose === 'exterior' ? 'exterior_model_url' : 'interior_model_url';
      await heritageAdminClient.updateHeritage(heritageId, {
        [field]: fileUrl,
        ...(heritageUpdatedAt ? { expected_updated_at: heritageUpdatedAt } : {}),
      });
    } else if (modelId !== undefined) {
      await studioClient.attachLibraryModel(modelId, sceneId);
    }
  };

  useEffect(() => {
    if (open) {
      setTab(initialPurpose === 'camera_path' ? 'r2' : 'library');
      setSelectedLibraryId(undefined);
      setLibrarySearch('');
      setLibraryError('');
      setNewUrl('');
      setNewFormat('glb');
      setSelectedKey(undefined);
      setSearch('');
      setError('');
      setPurpose(initialPurpose);
    }
  }, [open, initialPurpose]);

  useEffect(() => {
    if (!open || tab !== 'library') return;
    const controller = new AbortController();
    setLibraryLoading(true);
    setLibraryError('');
    const filterHeritageId = libraryScope === 'heritage' ? heritageId : undefined;
    void studioClient.listLibraryModels(filterHeritageId, controller.signal)
      .then(items => {
        if (!controller.signal.aborted) setLibraryItems(items);
      })
      .catch(failure => {
        if (!controller.signal.aborted) setLibraryError(failure instanceof Error ? failure.message : 'Unable to load 3D model library.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLibraryLoading(false);
      });
    return () => controller.abort();
  }, [open, tab, libraryScope, heritageId, attempt]);

  useEffect(() => {
    setInspection(null); setInspectionError('');
    if (!open || tab !== 'r2' || !selectedKey) return;
    const controller = new AbortController();
    void studioClient.inspectAsset(sceneId, selectedKey, controller.signal).then(result => {
      if (!controller.signal.aborted) setInspection(result);
    }).catch(error => { if (!controller.signal.aborted) setInspectionError(error instanceof Error ? error.message : 'Unable to inspect GLB metadata.'); });
    return () => controller.abort();
  }, [open, tab, sceneId, selectedKey, attempt]);

  const eligible = !!inspection && inspection.key === selectedKey && (r2Purpose === 'world' ? inspection.mesh_count > 0 : inspection.camera_path_eligible);

  useEffect(() => {
    if (!open || tab !== 'r2') return;
    const controller = new AbortController(); setLoading(true); setError('');
    if (!cursor) setPage(null);
    void studioClient.assets(sceneId, prefix, cursor, controller.signal).then(data => {
      if (!controller.signal.aborted) setPage(previous => cursor && previous?.prefix === data.prefix ? { ...data,
        folders: [...new Map([...previous.folders, ...data.folders].map(folder => [folder.prefix, folder])).values()],
        files: [...new Map([...previous.files, ...data.files].map(file => [file.key, file])).values()] } : data);
    }).catch(failure => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Unable to list R2 models.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, tab, sceneId, prefix, cursor, attempt]);

  const navigate = (folder: string) => { setPrefix(folder); setCursor(undefined); setSelectedKey(undefined); setSearch(''); };

  const filteredLibrary = libraryItems.filter(item =>
    item.file_url.toLocaleLowerCase().includes(librarySearch.toLocaleLowerCase()),
  );

  const libraryColumns: TableColumnsType<LibraryModelAsset> = [
    {
      title: 'Model',
      dataIndex: 'file_url',
      render: (url: string) => (
        <Button type="text" icon={<Box size={16} />} onClick={() => setSelectedLibraryId(libraryItems.find(i => i.file_url === url)?.id)} disabled={saving} title={url}>
          {urlFilename(url)}
        </Button>
      ),
    },
    { title: 'Format', dataIndex: 'format', width: 85, render: (fmt: string) => fmt.toUpperCase() },
    { title: 'LOD', dataIndex: 'lod_level', width: 70 },
    { title: 'Size', dataIndex: 'file_size_bytes', width: 110, render: (size: number | null) => size == null ? '—' : formatFileSize(size) },
  ];

  const rows: Entry[] = [...(page?.folders ?? []).map(folder => ({ key: folder.prefix, name: folder.name, kind: 'folder' as const })),
    ...(page?.files ?? []).map(file => ({ key: file.key, name: file.name, size: file.size_bytes, kind: 'model' as const }))]
    .filter(row => row.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));

  const columns: TableColumnsType<Entry> = [{ title: 'Asset Name', dataIndex: 'name', render: (_, row) => <Button type="text" icon={row.kind === 'folder' ? <FolderOpen size={16} /> : <Box size={16} />}
    onClick={() => row.kind === 'folder' ? navigate(row.key) : setSelectedKey(row.key)} disabled={saving} title={row.key}>{row.name}</Button> },
  { title: 'Size', width: 110, render: (_, row) => row.size === undefined ? '—' : formatFileSize(row.size) }];

  async function applyLibrary() {
    if (!selectedLibraryId || saving) return;
    const chosen = libraryItems.find(item => item.id === selectedLibraryId);
    if (!chosen) return;
    setSaving(true); onBusyChange(true); setLibraryError('');
    try {
      await assignToTarget(chosen.file_url, chosen.id);
      selected();
      close();
    } catch (failure) {
      setLibraryError(failure instanceof Error ? failure.message : 'Unable to attach model.');
    } finally {
      setSaving(false); onBusyChange(false);
    }
  }

  async function createAndAttachLibrary() {
    const trimmed = newUrl.trim();
    if (!trimmed || saving) return;
    setSaving(true); onBusyChange(true); setLibraryError('');
    try {
      const created = await studioClient.createLibraryModel({
        heritage_id: heritageId ?? null,
        file_url: trimmed,
        format: newFormat,
        lod_level: 0,
      });
      await assignToTarget(created.file_url, created.id);
      selected();
      close();
    } catch (failure) {
      setLibraryError(failure instanceof Error ? failure.message : 'Unable to add model.');
    } finally {
      setSaving(false); onBusyChange(false);
    }
  }

  async function applyR2() {
    if (!selectedKey || saving || !eligible) return;
    setSaving(true); onBusyChange(true); setError('');
    try {
      const state = await studioClient.selectModel(sceneId, signature, selectedKey, r2Purpose);
      if (isSharedTarget && heritageId) {
        const matched = state.models.find(m => m.file_url.endsWith(selectedKey) || m.file_url !== state.scene.camera_path_url);
        if (matched) {
          await assignToTarget(matched.file_url);
          await studioClient.detachLibraryModel(matched.id, sceneId).catch(() => undefined);
        }
      }
      selected(state);
      close();
    }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to assign model.'); }
    finally { setSaving(false); onBusyChange(false); }
  }

  const canApply = tab === 'library'
    ? !!selectedLibraryId && !libraryLoading
    : !!eligible && !loading;

  const modalTitle = purpose === 'exterior'
    ? 'Select Shared Exterior Model (All Scenes)'
    : purpose === 'interior'
      ? 'Select Shared Interior Model'
      : purpose === 'camera_path'
        ? 'Select GLB Camera Path'
        : 'Select Scene Override Model';

  return <Modal title={modalTitle} open={open} onCancel={() => { if (!saving) close(); }} width={820} destroyOnHidden maskClosable={!saving} keyboard={!saving} closable={!saving}
    footer={<><Button disabled={saving} onClick={close}>Cancel</Button><Button type="primary" loading={saving} disabled={!canApply} onClick={() => void (tab === 'library' ? applyLibrary() : applyR2())}>Apply selected model</Button></>}>
    <Tabs activeKey={tab} onChange={key => setTab(key as 'library' | 'r2')} items={[
      {
        key: 'library',
        label: '3D Library (model_asset)',
        children: <>
          <Alert type="info" showIcon style={{ marginBottom: 12 }} title="Select from standalone 3D Library or add a new model URL"
            description="Models live in the model_asset table independently of scenes and can be attached to multiple scenes." />
          <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 12 }} wrap>
            <Space>
              <Select aria-label="Library scope" value={libraryScope} disabled={saving} onChange={setLibraryScope} style={{ width: 180 }}
                options={[{ value: 'heritage', label: 'Current Heritage' }, { value: 'all', label: 'All 3D Models' }]} />
              <Input.Search aria-label="Search library models" placeholder="Search URL or filename" value={librarySearch} onChange={e => setLibrarySearch(e.target.value)} disabled={saving} style={{ width: 240 }} />
            </Space>
            <Button icon={<RefreshCw size={14} />} disabled={libraryLoading || saving} onClick={() => setAttempt(v => v + 1)}>Refresh</Button>
          </Space>
          <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
            <Input aria-label="New 3D model URL" placeholder="Add model URL (e.g. models/scene.glb or https://...)" value={newUrl} onChange={e => setNewUrl(e.target.value)} disabled={saving} />
            <Select aria-label="New 3D model format" value={newFormat} onChange={setNewFormat} disabled={saving} style={{ width: 100 }}
              options={[{ value: 'glb', label: 'GLB' }, { value: 'splat', label: 'SPLAT' }, { value: 'sog', label: 'SOG' }]} />
            <Button type="primary" icon={<Plus size={14} />} loading={saving} disabled={!newUrl.trim()} onClick={() => void createAndAttachLibrary()}>Add &amp; Attach</Button>
          </Space.Compact>
          {libraryError && <Alert type="error" showIcon style={{ marginBottom: 12 }} title="Library error" description={libraryError} />}
          <Table<LibraryModelAsset> size="small" loading={libraryLoading} dataSource={filteredLibrary} columns={libraryColumns} pagination={{ pageSize: 8 }} scroll={{ y: 260, x: 520 }} rowKey="id"
            rowSelection={{ type: 'radio', selectedRowKeys: selectedLibraryId ? [selectedLibraryId] : [], onChange: keys => setSelectedLibraryId(keys[0] as number | undefined), getCheckboxProps: () => ({ disabled: saving }) }} />
        </>,
      },
      {
        key: 'r2',
        label: 'R2 Bucket',
        children: <>
          <Alert type="info" showIcon title="Reuse an existing file from the Heritage bucket" description="Only updates the model for this scene. R2 files are not overwritten, copied, or deleted. A GLB camera path must contain a camera and animation." />
          <Breadcrumb style={{ margin: '16px 0' }} items={[{ title: <Button type="link" onClick={() => navigate('')}>R2 · {page?.bucket ?? 'Heritage'}</Button> },
            ...prefix.split('/').filter(Boolean).map((name, index, parts) => ({ title: <Button type="link" onClick={() => navigate(parts.slice(0, index + 1).join('/') + '/')}>{name}</Button> }))]} />
          <Input.Search aria-label="Search R2 models" placeholder="Search GLB files in this folder" value={search} onChange={event => setSearch(event.target.value)} disabled={saving} />
          <Select aria-label="R2 model role" value={purpose} disabled={saving} onChange={val => setPurpose(val as StudioPickerTarget)} style={{ width: '100%', margin: '12px 0' }}
            options={[{ value:'exterior', label:'Shared Exterior Model (All Scenes)' }, { value:'interior', label:'Shared Interior Model' }, { value:'world', label:'Scene Override Model (This Scene Only)' }, { value:'camera_path', label:'GLB Camera Path' }]} />
          {selectedKey && <Alert showIcon type={inspectionError || (inspection && !eligible) ? 'warning' : 'info'}
            title={inspectionError || (inspection ? `${inspection.mesh_count} mesh · ${inspection.camera_count} camera · ${inspection.animations.length} animation` : 'Inspecting GLB metadata…')}
            description={inspection ? (eligible ? `${inspection.clip_name ?? 'Static model'}${inspection.duration_sec ? ` · ${inspection.duration_sec}s` : ''}`
              : r2Purpose === 'world' ? 'This file has no renderable meshes. Choose another model.' : 'Selected animation does not drive a camera. Choose a dedicated path file.') : undefined} />}
          {error && <Alert type="error" showIcon title="Unable to load or apply model" description={error} action={<Button icon={<RefreshCw size={14} />} onClick={() => setAttempt(value => value + 1)}>Retry</Button>} />}
          <Table<Entry> size="small" loading={loading} dataSource={rows} columns={columns} pagination={false} scroll={{ y: 300, x: 430 }} rowKey="key"
            rowSelection={{ type:'radio', selectedRowKeys:selectedKey ? [selectedKey] : [], onChange: keys => setSelectedKey(keys[0] as string | undefined), getCheckboxProps: row => ({ disabled:row.kind === 'folder' || saving }) }} />
          {page?.next_cursor && <Button disabled={loading || saving} onClick={() => setCursor(page.next_cursor!)}>Load more from R2</Button>}
        </>,
      },
    ]} />
  </Modal>;
}
