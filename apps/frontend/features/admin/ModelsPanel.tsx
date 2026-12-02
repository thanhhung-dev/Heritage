'use client';
import { useState } from 'react';
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Table } from 'antd';
import { adminApi, jsonBody } from './api';
import { useAdminAccess } from './AdminShell';
import { QueryState } from './AdminPage';
import { useAdminQuery } from './use-admin-query';
import AssetUpload from './AssetUpload';
interface ModelFields { file_url: string; format: 'glb' | 'gltf'; lod_level: number; compression?: string | null; file_size_bytes?: number | null }
interface Model extends ModelFields { id: number; scene_id: number }
export default function ModelsPanel({ sceneId }: { sceneId: number }) {
  const { can } = useAdminAccess(), query = useAdminQuery<Model[]>(`/scenes/${sceneId}/models`);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [form] = Form.useForm<ModelFields>();
  async function save(fields: ModelFields) {
    if (busy) return; setBusy(true); setError('');
    try { await adminApi(`/scenes/${sceneId}/models`, { method: 'POST', ...jsonBody(fields) }); setOpen(false); query.reload(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to assign model.'); }
    finally { setBusy(false); }
  }
  async function remove(row:Model){
    if(busy)return;setBusy(true);setError('');
    try{await adminApi(`/scenes/${sceneId}/models/${row.id}`,{method:'DELETE'});query.reload();}
    catch(failure){setError(failure instanceof Error?failure.message:'Unable to remove assignment.');}finally{setBusy(false);}
  }
  return <>{can('scene.manage') && <Button onClick={() => { form.resetFields(); setError(''); setOpen(true); }}>Assign model</Button>}<QueryState {...query} />{query.data && <Table<Model> rowKey="id" dataSource={query.data} pagination={false} columns={[
    { title: 'Asset', dataIndex: 'file_url', ellipsis: true }, { title: 'Format', dataIndex: 'format' }, { title: 'LOD', dataIndex: 'lod_level' }, { title: 'Compression', dataIndex: 'compression' },
    {title:'Actions',render:(_,row)=>can('scene.manage')&&<Popconfirm title="Remove this model assignment?" onConfirm={()=>remove(row)}><Button danger loading={busy}>Remove</Button></Popconfirm>},
  ]} />}
    <Modal title="Assign model" open={open} onCancel={() => !busy && setOpen(false)} onOk={() => form.submit()} confirmLoading={busy} destroyOnHidden>
      {error && <Alert type="error" message={error} role="alert" />}<Form form={form} layout="vertical" onFinish={save} preserve={false} initialValues={{ format: 'glb', lod_level: 0 }}>
        <Form.Item name="file_url" label="Model asset" rules={[{ required: true }]}><Input placeholder="HTTPS model URL or R2 key" /></Form.Item><AssetUpload purpose="model" onStored={url => form.setFieldValue('file_url',url)} /><Form.Item name="format" label="Format"><Select options={[{ value: 'glb', label: 'GLB' }, { value: 'gltf', label: 'glTF' }]} /></Form.Item><Form.Item name="lod_level" label="LOD level"><InputNumber min={0} max={8} /></Form.Item><Form.Item name="compression" label="Compression"><Input maxLength={32} /></Form.Item><Form.Item name="file_size_bytes" label="File size (bytes)"><InputNumber min={1} max={2147483647} /></Form.Item>
      </Form>
    </Modal>
  </>;
}
