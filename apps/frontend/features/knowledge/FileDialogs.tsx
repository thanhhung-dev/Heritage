'use client';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Typography } from 'antd';
import { FolderPlus, Trash2 } from 'lucide-react';
import { ApiError } from '@/lib/api';
import { changeR2Folder, knowledgeApi, knowledgeError } from '@/services/knowledge.service';
import type { KnowledgeFile, KnowledgeFolder } from './types';
import styles from './library-workspace.module.css';

const folderRules = [{ required: true, whitespace: true, message: 'Enter a folder name.' }, {
  validator: async (_: unknown, name: string) => {
    if (!name) return;
    if (name !== name.trim() || name !== name.normalize('NFC') || ['.', '..'].includes(name)
      || /[/\\\p{Cc}]/u.test(name) || new TextEncoder().encode(name).length > 255) {
      throw new Error('Use a name up to 255 UTF-8 bytes, without slashes, control characters or surrounding spaces.');
    }
  },
}];

export function CreateFolderDialog({ prefix, open, close, created }: { prefix: string; open: boolean; close: () => void; created: () => void }) {
  const [form] = Form.useForm<{ name: string }>();
  const [error, setError] = useState(''), [busy, setBusy] = useState(false); const lock = useRef(false);
  useEffect(() => { if (open) { form.resetFields(); setError(''); } }, [open, prefix, form]);
  async function submit({ name }: { name: string }) {
    if (lock.current) return; lock.current = true; setBusy(true); setError('');
    try { await knowledgeApi.createFolder(prefix, name); created(); close(); }
    catch (failure) { setError(knowledgeError(failure)); }
    finally { lock.current = false; setBusy(false); }
  }
  return <Modal title="Create folder" open={open} onCancel={() => { if (!busy) close(); }} onOk={() => form.submit()} okText="Create folder"
    confirmLoading={busy} closable={!busy} maskClosable={!busy} keyboard={!busy} cancelButtonProps={{ disabled: busy }} destroyOnHidden className={styles.uploadModal}>
    <div className={styles.uploadBody}>
      <div className={styles.destination}><FolderPlus size={21} color="#b98932" /><div className={styles.destinationText}><span>LOCATION</span><strong>{prefix || 'All documents /'}</strong></div></div>
      <Form form={form} layout="vertical" onFinish={values => void submit(values)} disabled={busy} requiredMark={false}>
        <Form.Item name="name" label="Folder name" rules={folderRules}><Input id="knowledge-folder-name" autoFocus placeholder="e.g. Conservation reports" autoComplete="off" /></Form.Item>
      </Form>
      {error && <Alert type="error" showIcon title={error} />}
    </div>
  </Modal>;
}

export function DeleteFileDialog({ file, close, deleted }: { file: KnowledgeFile | null; close: () => void; deleted: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''); const lock = useRef(false);
  useEffect(() => { setError(''); }, [file?.key]);
  async function remove() {
    if (!file || lock.current) return; lock.current = true; setBusy(true); setError('');
    try { await knowledgeApi.deleteObject(file.key); deleted(); close(); }
    catch (failure) { if (failure instanceof ApiError && failure.status === 404) { deleted(); close(); } else setError(knowledgeError(failure)); }
    finally { lock.current = false; setBusy(false); }
  }
  return <Modal title="Delete this file?" open={Boolean(file)} onCancel={() => { if (!busy) close(); }} onOk={() => void remove()}
    okText="Delete file" confirmLoading={busy} okButtonProps={{ danger: true, icon: <Trash2 size={15} /> }} cancelButtonProps={{ disabled: busy }}
    destroyOnHidden maskClosable={!busy} closable={!busy} keyboard={!busy} className={styles.uploadModal}>
    <div className={styles.uploadBody}>
      <Alert type="warning" showIcon title="This action cannot be undone" description="Only the selected original file will be deleted. Other files and folders will stay in your library." />
      <div><Typography.Text strong>{file?.name}</Typography.Text><p className={styles.previewPath}>{file?.key}</p></div>
      {error && <Alert type="error" showIcon title={error} />}
    </div>
  </Modal>;
}

export function ManageFolderDialog({ folder, mode, close, saved }: { folder: KnowledgeFolder | null; mode: 'rename' | 'delete'; close: () => void; saved: () => void }) {
  const [form] = Form.useForm<{ name: string }>();
  const [error, setError] = useState(''), [busy, setBusy] = useState(false); const lock = useRef(false);
  useEffect(() => { if (folder) { if (mode === 'rename') form.setFieldsValue({ name: folder.name }); setError(''); } }, [folder, mode, form]);
  async function submit(name?: string) {
    if (!folder || lock.current) return; lock.current = true; setBusy(true); setError('');
    try { await changeR2Folder(folder.prefix, mode === 'rename' ? name : undefined); saved(); close(); }
    catch (failure) { setError(knowledgeError(failure)); }
    finally { lock.current = false; setBusy(false); }
  }
  return <Modal title={mode === 'rename' ? 'Rename folder' : 'Delete folder?'} open={Boolean(folder)} onCancel={() => { if (!busy) close(); }}
    onOk={() => { if (mode === 'rename') form.submit(); else void submit(); }} confirmLoading={busy} okText={mode === 'rename' ? 'Rename folder' : 'Delete folder'}
    okButtonProps={{ danger: mode === 'delete' }} closable={!busy} maskClosable={!busy} keyboard={!busy} cancelButtonProps={{ disabled: busy }} destroyOnHidden className={styles.uploadModal}>
    <div className={styles.uploadBody}>
      <Alert type={mode === 'delete' ? 'warning' : 'info'} showIcon title="Only empty folders can be changed" description="Move or remove their files first. Populated folders and the bucket root are protected." />
      <Typography.Text code className={styles.previewPath}>{folder?.prefix}</Typography.Text>
      {mode === 'rename' && <Form form={form} layout="vertical" onFinish={({ name }) => void submit(name)} disabled={busy} requiredMark={false}>
        <Form.Item name="name" label="Folder name" rules={folderRules}><Input id="rename-r2-folder" autoFocus autoComplete="off" /></Form.Item>
      </Form>}
      {error && <Alert type="error" showIcon title={error} />}
    </div>
  </Modal>;
}
