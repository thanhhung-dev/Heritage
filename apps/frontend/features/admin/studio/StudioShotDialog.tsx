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
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to create scene.'); }
    finally { setBusy(false); onBusyChange(false); }
  }
  return <Modal title="Add scene sharing this model" open={open} destroyOnHidden onCancel={() => { if (!busy) close(); }} onOk={() => form.submit()}
    okText="Create scene" cancelText="Cancel" confirmLoading={busy} closable={!busy} maskClosable={!busy} keyboard={!busy} cancelButtonProps={{ disabled:busy }}>
    <Alert type="info" showIcon title="One model, multiple story angles" description="Reuses the model and camera setup from the saved scene without duplicating R2 files. Audio and hotspots are authored separately for the new scene." />
    <Form form={form} layout="vertical" onFinish={values => void submit(values)} disabled={busy} preserve={false}>
      <Form.Item label="New scene title" name="title" rules={[{ required:true, whitespace:true, message:'Enter a scene title.' }, { max:250 }]}>
        <Input aria-label="New scene title" maxLength={250} autoComplete="off" />
      </Form.Item>
      <Form.Item label="New scene story" name="description" rules={[{ max:20000 }]}>
        <Input.TextArea aria-label="New scene story" rows={5} maxLength={20000} showCount />
      </Form.Item>
    </Form>
    {error && <Alert type="error" showIcon title="Unable to create scene" description={error} />}
  </Modal>;
}
