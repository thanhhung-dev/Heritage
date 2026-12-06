'use client';
import { useEffect, useState } from 'react';
import { Alert, Form, Input, Modal } from 'antd';
import type { StudioNarrative } from '@/types/studio';
import { studioClient } from '../heritages/studio-client';

export default function StudioShotDialog({ open, close, sceneId, signature, source, created, onBusyChange }: {
  open: boolean; close: () => void; sceneId: number; signature: string; source: StudioNarrative;
  created: (id: number) => void; onBusyChange: (busy: boolean) => void;
}) {
  const [form] = Form.useForm<{ title: string; description: string }>();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { if (open) { setError(''); form.setFieldsValue({ title: '', description: '' }); } }, [open, form]);
  async function submit(values: { title: string; description: string }) {
    if (busy) return;
    setBusy(true); onBusyChange(true); setError('');
    try {
      const state = await studioClient.createShot(sceneId, signature, { ...source, title: values.title.trim(), description: values.description ?? '' });
      close(); created(state.scene.id);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Không tạo được phân cảnh.'); }
    finally { setBusy(false); onBusyChange(false); }
  }
  return <Modal title="Thêm phân cảnh cùng model" open={open} destroyOnHidden onCancel={() => { if (!busy) close(); }} onOk={() => form.submit()}
    okText="Tạo phân cảnh" cancelText="Hủy" confirmLoading={busy} closable={!busy} maskClosable={!busy} keyboard={!busy} cancelButtonProps={{ disabled:busy }}>
    <Alert type="info" showIcon title="Một model, nhiều góc kể chuyện" description="Dùng lại model và cấu hình camera của phân cảnh đã lưu. File R2 không bị nhân đôi. Audio và hotspot được biên tập riêng cho cảnh mới." />
    <Form form={form} layout="vertical" onFinish={values => void submit(values)} disabled={busy} preserve={false}>
      <Form.Item label="Tên phân cảnh mới" name="title" rules={[{ required:true, whitespace:true, message:'Nhập tên phân cảnh.' }, { max:250 }]}>
        <Input aria-label="Tên phân cảnh mới" maxLength={250} autoComplete="off" />
      </Form.Item>
      <Form.Item label="Câu chuyện của phân cảnh mới" name="description" rules={[{ max:20000 }]}>
        <Input.TextArea aria-label="Câu chuyện của phân cảnh mới" rows={5} maxLength={20000} showCount />
      </Form.Item>
    </Form>
    {error && <Alert type="error" showIcon title="Chưa tạo được phân cảnh" description={error} />}
  </Modal>;
}
