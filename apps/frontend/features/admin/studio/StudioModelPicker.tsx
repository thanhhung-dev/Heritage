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
    }).catch(error => { if (!controller.signal.aborted) setInspectionError(error instanceof Error ? error.message : 'Không kiểm tra được GLB.'); });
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
    }).catch(failure => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Không đọc được model R2.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, sceneId, prefix, cursor, attempt]);
  const navigate = (folder: string) => { setPrefix(folder); setCursor(undefined); setSelectedKey(undefined); setSearch(''); };
  const rows: Entry[] = [...(page?.folders ?? []).map(folder => ({ key: folder.prefix, name: folder.name, kind: 'folder' as const })),
    ...(page?.files ?? []).map(file => ({ key: file.key, name: file.name, size: file.size_bytes, kind: 'model' as const }))]
    .filter(row => row.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const columns: TableColumnsType<Entry> = [{ title: 'Tên tài nguyên', dataIndex: 'name', render: (_, row) => <Button type="text" icon={row.kind === 'folder' ? <FolderOpen size={16} /> : <Box size={16} />}
    onClick={() => row.kind === 'folder' ? navigate(row.key) : setSelectedKey(row.key)} disabled={saving} title={row.key}>{row.name}</Button> },
  { title: 'Dung lượng', width: 110, render: (_, row) => row.size === undefined ? '—' : formatFileSize(row.size) }];
  async function apply() {
    if (!selectedKey || saving || !eligible) return;
    setSaving(true); onBusyChange(true); setError('');
    try { const state = await studioClient.selectModel(sceneId, signature, selectedKey, purpose); selected(state); close(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Không gán được model.'); }
    finally { setSaving(false); onBusyChange(false); }
  }
  return <Modal title="Chọn model có sẵn trên R2" open={open} onCancel={() => { if (!saving) close(); }} width={780} destroyOnHidden maskClosable={!saving} keyboard={!saving} closable={!saving}
    footer={<><Button disabled={saving} onClick={close}>Hủy</Button><Button type="primary" loading={saving} disabled={!eligible || loading} onClick={() => void apply()}>Áp dụng model</Button></>}>
    <Alert type="info" showIcon title="Dùng lại file đã có trong bucket Heritage" description="Chỉ cập nhật model của phân cảnh này. File R2 không bị ghi đè, sao chép hoặc xóa. GLB camera path cần chứa camera và animation." />
    <Breadcrumb style={{ margin: '16px 0' }} items={[{ title: <Button type="link" onClick={() => navigate('')}>R2 · {page?.bucket ?? 'Heritage'}</Button> },
      ...prefix.split('/').filter(Boolean).map((name, index, parts) => ({ title: <Button type="link" onClick={() => navigate(parts.slice(0, index + 1).join('/') + '/')}>{name}</Button> }))]} />
    <Input.Search aria-label="Tìm model R2" placeholder="Tìm GLB trong thư mục này" value={search} onChange={event => setSearch(event.target.value)} disabled={saving} />
    <Select aria-label="Vai trò model R2" value={purpose} disabled={saving} onChange={setPurpose} style={{ width: '100%', margin: '12px 0' }} options={[{ value:'world', label:'Model 3D của phân cảnh' }, { value:'camera_path', label:'GLB camera path' }]} />
    {selectedKey && <Alert showIcon type={inspectionError || (inspection && !eligible) ? 'warning' : 'info'}
      title={inspectionError || (inspection ? `${inspection.mesh_count} mesh · ${inspection.camera_count} camera · ${inspection.animations.length} animation` : 'Đang kiểm tra metadata GLB…')}
      description={inspection ? (eligible ? `${inspection.clip_name ?? 'Model tĩnh'}${inspection.duration_sec ? ` · ${inspection.duration_sec}s` : ''}`
        : purpose === 'world' ? 'File này không có mesh để hiển thị. Chọn model khác.' : 'Animation được chọn không điều khiển camera. Chọn file path riêng.') : undefined} />}
    {error && <Alert type="error" showIcon title="Chưa đọc hoặc áp dụng được model" description={error} action={<Button icon={<RefreshCw size={14} />} onClick={() => setAttempt(value => value + 1)}>Thử lại</Button>} />}
    <Table<Entry> size="small" loading={loading} dataSource={rows} columns={columns} pagination={false} scroll={{ y: 300, x: 430 }} rowKey="key"
      rowSelection={{ type:'radio', selectedRowKeys:selectedKey ? [selectedKey] : [], onChange: keys => setSelectedKey(keys[0] as string | undefined), getCheckboxProps: row => ({ disabled:row.kind === 'folder' || saving }) }} />
    {page?.next_cursor && <Button disabled={loading || saving} onClick={() => setCursor(page.next_cursor!)}>Tải thêm từ R2</Button>}
  </Modal>;
}
