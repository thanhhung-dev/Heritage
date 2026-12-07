'use client';
import { useEffect, useState } from 'react';
import { Alert, Breadcrumb, Button, Input, Modal, Select, Table, type TableColumnsType } from 'antd';
import { Box, FolderOpen, RefreshCw } from 'lucide-react';
import { studioClient, type StudioState } from '../heritages/studio-client';
import type { StudioAssetPage, StudioAssetInspection, StudioModelPurpose } from '@/types/studio';
import { formatFileSize } from '@/features/knowledge/file-policy';

interface Entry { key: string; name: string; kind: 'folder' | 'model'; size?: number }
export default function StudioModelPicker({ sceneId, signature, open, close, selected, onBusyChange, initialPurpose = 'world' }: {
  sceneId: number; signature: string; open: boolean; close: () => void; selected: (state: StudioState) => void; onBusyChange: (busy: boolean) => void;
  initialPurpose?: StudioModelPurpose;
}) {
  const [prefix, setPrefix] = useState(''), [cursor, setCursor] = useState<string>();
  const [page, setPage] = useState<StudioAssetPage | null>(null), [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState('');
  const [selectedKey, setSelectedKey] = useState<string>(), [search, setSearch] = useState('');
  const [purpose, setPurpose] = useState<'world' | 'camera_path'>('world');
  const [inspection, setInspection] = useState<StudioAssetInspection | null>(null), [inspectionError, setInspectionError] = useState('');
  useEffect(() => { if (open) { setSelectedKey(undefined); setSearch(''); setError(''); setPurpose(initialPurpose); } }, [open, initialPurpose]);
  useEffect(() => {
    setInspection(null); setInspectionError('');
    if (!open || !selectedKey) return;
    const controller = new AbortController();
    void studioClient.inspectAsset(sceneId, selectedKey, controller.signal).then(result => {
      if (!controller.signal.aborted) setInspection(result);
    }).catch(error => { if (!controller.signal.aborted) setInspectionError(error instanceof Error ? error.message : 'Unable to inspect GLB metadata.'); });
    return () => controller.abort();
  }, [open, sceneId, selectedKey, attempt]);
  const eligible = !!inspection && inspection.key === selectedKey && (purpose === 'world' ? inspection.mesh_count > 0 : inspection.camera_path_eligible);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController(); setLoading(true); setError('');
    if (!cursor) setPage(null);
    void studioClient.assets(sceneId, prefix, cursor, controller.signal).then(data => {
      if (!controller.signal.aborted) setPage(previous => cursor && previous?.prefix === data.prefix ? { ...data,
        folders: [...new Map([...previous.folders, ...data.folders].map(folder => [folder.prefix, folder])).values()],
        files: [...new Map([...previous.files, ...data.files].map(file => [file.key, file])).values()] } : data);
    }).catch(failure => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Unable to list R2 models.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, sceneId, prefix, cursor, attempt]);
  const navigate = (folder: string) => { setPrefix(folder); setCursor(undefined); setSelectedKey(undefined); setSearch(''); };
  const rows: Entry[] = [...(page?.folders ?? []).map(folder => ({ key: folder.prefix, name: folder.name, kind: 'folder' as const })),
    ...(page?.files ?? []).map(file => ({ key: file.key, name: file.name, size: file.size_bytes, kind: 'model' as const }))]
    .filter(row => row.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const columns: TableColumnsType<Entry> = [{ title: 'Asset Name', dataIndex: 'name', render: (_, row) => <Button type="text" icon={row.kind === 'folder' ? <FolderOpen size={16} /> : <Box size={16} />}
    onClick={() => row.kind === 'folder' ? navigate(row.key) : setSelectedKey(row.key)} disabled={saving} title={row.key}>{row.name}</Button> },
  { title: 'Size', width: 110, render: (_, row) => row.size === undefined ? '—' : formatFileSize(row.size) }];
  async function apply() {
    if (!selectedKey || saving || !eligible) return;
    setSaving(true); onBusyChange(true); setError('');
    try { const state = await studioClient.selectModel(sceneId, signature, selectedKey, purpose); selected(state); close(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to assign model.'); }
    finally { setSaving(false); onBusyChange(false); }
  }
  return <Modal title="Select existing model from R2" open={open} onCancel={() => { if (!saving) close(); }} width={780} destroyOnHidden maskClosable={!saving} keyboard={!saving} closable={!saving}
    footer={<><Button disabled={saving} onClick={close}>Cancel</Button><Button type="primary" loading={saving} disabled={!eligible || loading} onClick={() => void apply()}>Apply model</Button></>}>
    <Alert type="info" showIcon title="Reuse an existing file from the Heritage bucket" description="Only updates the model for this scene. R2 files are not overwritten, copied, or deleted. A GLB camera path must contain a camera and animation." />
    <Breadcrumb style={{ margin: '16px 0' }} items={[{ title: <Button type="link" onClick={() => navigate('')}>R2 · {page?.bucket ?? 'Heritage'}</Button> },
      ...prefix.split('/').filter(Boolean).map((name, index, parts) => ({ title: <Button type="link" onClick={() => navigate(parts.slice(0, index + 1).join('/') + '/')}>{name}</Button> }))]} />
    <Input.Search aria-label="Search R2 models" placeholder="Search GLB files in this folder" value={search} onChange={event => setSearch(event.target.value)} disabled={saving} />
    <Select aria-label="R2 model role" value={purpose} disabled={saving} onChange={setPurpose} style={{ width: '100%', margin: '12px 0' }} options={[{ value:'world', label:'Scene 3D Model' }, { value:'camera_path', label:'GLB Camera Path' }]} />
    {selectedKey && <Alert showIcon type={inspectionError || (inspection && !eligible) ? 'warning' : 'info'}
      title={inspectionError || (inspection ? `${inspection.mesh_count} mesh · ${inspection.camera_count} camera · ${inspection.animations.length} animation` : 'Inspecting GLB metadata…')}
      description={inspection ? (eligible ? `${inspection.clip_name ?? 'Static model'}${inspection.duration_sec ? ` · ${inspection.duration_sec}s` : ''}`
        : purpose === 'world' ? 'This file has no renderable meshes. Choose another model.' : 'Selected animation does not drive a camera. Choose a dedicated path file.') : undefined} />}
    {error && <Alert type="error" showIcon title="Unable to load or apply model" description={error} action={<Button icon={<RefreshCw size={14} />} onClick={() => setAttempt(value => value + 1)}>Retry</Button>} />}
    <Table<Entry> size="small" loading={loading} dataSource={rows} columns={columns} pagination={false} scroll={{ y: 300, x: 430 }} rowKey="key"
      rowSelection={{ type:'radio', selectedRowKeys:selectedKey ? [selectedKey] : [], onChange: keys => setSelectedKey(keys[0] as string | undefined), getCheckboxProps: row => ({ disabled:row.kind === 'folder' || saving }) }} />
    {page?.next_cursor && <Button disabled={loading || saving} onClick={() => setCursor(page.next_cursor!)}>Load more from R2</Button>}
  </Modal>;
}
