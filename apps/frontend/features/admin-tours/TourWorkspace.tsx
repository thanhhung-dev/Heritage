'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { Alert, Button, ConfigProvider, Empty, Form, Input, InputNumber, Modal, Radio, Select, theme } from 'antd';
import { HolderOutlined, ArrowLeftOutlined, ArrowUpOutlined, ArrowDownOutlined, PlusOutlined, SoundOutlined } from '@ant-design/icons';
import { Scene, Material, MOCK_TOURS, createMockScenes, reorderScenes, formatDuration, validateScene } from './mock-scenes';
import styles from './tour-workspace.module.css';

type SceneValues = Pick<Scene, 'title' | 'slug' | 'description' | 'duration' | 'model' | 'ambient'>;
const EMPTY_VALUES: SceneValues = { title: '', slug: '', description: '', duration: 60, model: 'exterior', ambient: 'main' };
type WorkspaceProps = { heritage?: { id: string; title: string; scenes: Scene[] }; onBack?: () => void; onDirtyChange?: (dirty: boolean) => void; onScenesChange?: (scenes: Scene[]) => void; registerUrl?: (url: string) => void };

export default function TourWorkspace(props: WorkspaceProps) {
  return <ConfigProvider theme={{ inherit: false, algorithm: theme.defaultAlgorithm, cssVar: { prefix: 'admin-tour' } }}><WorkspaceContent {...props} /></ConfigProvider>;
}

function WorkspaceContent({ heritage, onBack, onDirtyChange, onScenesChange, registerUrl }: WorkspaceProps) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const initialScenes = useRef(heritage?.scenes || createMockScenes('hue'));
  const [scenes, setScenes] = useState<Scene[]>(() => initialScenes.current);
  const [tourId, setTourId] = useState('hue');
  const tour = heritage || MOCK_TOURS.find(item => item.id === tourId)!;
  const savedTours = useRef(new Map<string, Scene[]>([['hue', createMockScenes('hue')]]));
  const [selected, setSelected] = useState(initialScenes.current[1]?.id || initialScenes.current[0]?.id || '');
  const [savedOrder, setSavedOrder] = useState(initialScenes.current.map(scene => scene.id).join(','));
  const [dragged, setDragged] = useState<string | null>(null);
  const draggedId = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [notice, setNotice] = useState('Mock workspace · Changes are stored in this page session only.');
  const [preview, setPreview] = useState(false);
  const [question, setQuestion] = useState(false);
  const [newQuestion, setNewQuestion] = useState('');
  const [draftQuestions, setDraftQuestions] = useState<string[]>(initialScenes.current[1]?.questions || initialScenes.current[0]?.questions || []);
  const [draftMaterials, setDraftMaterials] = useState<Material[]>(initialScenes.current[1]?.materials || initialScenes.current[0]?.materials || []);
  const [saving, setSaving] = useState<'scene' | 'order' | null>(null);
  const [saveError, setSaveError] = useState<'scene' | 'order' | null>(null);
  const [failNextSave, setFailNextSave] = useState(false);
  const [form] = Form.useForm<SceneValues>();
  const createdUrls = useRef(new Set<string>());
  const scene = scenes.find(item => item.id === selected);
  const changed = scenes.map(item => item.id).join(',') !== savedOrder;
  const hasUnsaved = dirty || changed;
  useEffect(() => onDirtyChange?.(hasUnsaved), [hasUnsaved, onDirtyChange]);
  useEffect(() => {
    const urls = createdUrls.current;
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, []);
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsaved]);
  useEffect(() => {
    if (!hasUnsaved) return;
    const confirmLink = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') as HTMLAnchorElement | null : null;
      if (!link || link.target === '_blank' || link.origin !== location.origin || link.href === location.href) return;
      event.preventDefault(); event.stopPropagation();
      setPending(() => () => router.push(link.pathname + link.search + link.hash));
    };
    document.addEventListener('click', confirmLink, true);
    return () => document.removeEventListener('click', confirmLink, true);
  }, [hasUnsaved, router]);

  function confirmNavigation(action: () => void, includeOrder = false) {
    if (dirty || (includeOrder && changed)) setPending(() => action);
    else action();
  }
  function loadForm(item?: Scene) {
    form.resetFields();
    form.setFieldsValue(item || EMPTY_VALUES);
    setDraftQuestions(item ? [...item.questions] : []);
    setDraftMaterials(item ? [...item.materials] : []);
    setDirty(false); setSaveError(null);
  }
  function openScene(item: Scene) {
    confirmNavigation(() => { setSelected(item.id); setCreating(false); loadForm(item); });
  }
  function changeTour(id: string) {
    confirmNavigation(() => {
      // Restore saved order before leaving; unsaved ordering changes are discarded.
      const orderedIds = savedOrder.split(',');
      savedTours.current.set(tourId, [...scenes].sort((a, b) => orderedIds.indexOf(a.id) - orderedIds.indexOf(b.id)));
      const next = savedTours.current.get(id) || createMockScenes(id);
      setTourId(id); setScenes(next); setSelected(next[1]?.id || next[0]?.id || '');
      setSavedOrder(next.map(item => item.id).join(',')); setCreating(false); loadForm(next[1] || next[0]);
      setNotice('Selected ' + MOCK_TOURS.find(item => item.id === id)!.title + '.');
    }, true);
  }
  function move(id: string, targetId: string) {
    const next = reorderScenes(scenes, id, targetId);
    setScenes(next); setDropTarget(null); setDragged(null); draggedId.current = null;
    if (next !== scenes) setNotice('Scene order changed. Select Save order to keep it.');
  }
  async function save(values: SceneValues) {
    const error = validateScene(values, scenes, creating ? undefined : selected);
    if (error) { form.setFields([{ name: 'slug', errors: [error] }]); return; }
    setSaving('scene'); setSaveError(null);
    try {
      if (failNextSave) { setFailNextSave(false); throw new Error('Mock save failure'); }
      await Promise.resolve();
      const item: Scene = { ...values, title: values.title.trim(), id: creating ? crypto.randomUUID() : selected,
        pinned: creating ? scenes.length === 0 : !!scene?.pinned, questions: [...draftQuestions], materials: [...draftMaterials] };
      const next = creating ? [...scenes, item] : scenes.map(entry => entry.id === selected ? item : entry);
      setScenes(next); setSelected(item.id); setCreating(false); setDirty(false);
      if (creating) setSavedOrder(current => current ? current + ',' + item.id : item.id);
      const orderedIds = [...savedOrder.split(','), ...(creating ? [item.id] : [])];
      onScenesChange?.([...next].sort((a, b) => orderedIds.indexOf(a.id) - orderedIds.indexOf(b.id)));
      setNotice('Scene saved in the mock workspace.');
    } catch { setSaveError('scene'); } finally { setSaving(null); }
  }
  async function saveOrder() {
    setSaving('order'); setSaveError(null);
    try {
      if (failNextSave) { setFailNextSave(false); throw new Error('Mock order failure'); }
      await Promise.resolve();
      setSavedOrder(scenes.map(item => item.id).join(','));
      onScenesChange?.(scenes);
      setNotice('Scene order saved in the mock workspace.');
    } catch { setSaveError('order'); } finally { setSaving(null); }
  }
  function addFiles(files: FileList | null) {
    if (!files) return;
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'];
    const valid: Material[] = [];
    let rejected = 0;
    Array.from(files).forEach(file => {
      if (!allowed.includes(file.type) || file.size > 50 * 1024 * 1024) { rejected++; return; }
      const url = URL.createObjectURL(file); if (registerUrl) registerUrl(url); else createdUrls.current.add(url);
      valid.push({ id: crypto.randomUUID(), name: file.name, url, type: file.type.startsWith('image/') ? 'image' : 'video' });
    });
    if (valid.length) { setDraftMaterials(current => [...current, ...valid]); setDirty(true); }
    setNotice(rejected ? 'Some files were rejected. Use JPG, PNG, WebP, MP4 or WebM up to 50 MB per file.' : 'Local previews added. Save the scene to keep them in this session.');
  }

  return <div className={styles.workspace} lang="en" data-ready={ready}>
    <header className={styles.header}>
      <div>{onBack && <Button className={styles.backButton} icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={() => confirmNavigation(onBack, true)}>Back to heritage list</Button>}<p>Heritage / {tour.title} / Tour workspace</p><h1>Tour storyboard · {tour.title}</h1></div>
      <div><p>{scenes.length} scenes · {formatDuration(scenes.reduce((sum, item) => sum + item.duration, 0))} estimated</p><p>{changed ? '● Order changed' : 'Order saved'}{dirty ? ' · Unsaved scene' : ''}</p></div>
      <Button onClick={() => setPreview(true)} disabled={!scenes.length}>Preview Draft</Button>
      <Button aria-label="Save order" className={styles.primary} loading={saving === 'order'} disabled={!changed || saving !== null} onClick={saveOrder}>Save order</Button>
    </header>
    {!heritage && <div className={styles.toolbar}><label htmlFor="workspace-tour">Heritage tour</label><Select id="workspace-tour" aria-label="Heritage tour" value={tourId} options={MOCK_TOURS.map(item => ({label: item.title, value: item.id}))} onChange={changeTour} /></div>}
    <p className={styles.notice} role="status" aria-live="polite">{notice}</p>
    {saveError && <Alert type="error" showIcon title={saveError === 'scene' ? 'Unable to save the scene. Your changes are still available.' : 'Unable to save the order. Your reordered scenes are still available.'} action={<Button onClick={() => saveError === 'scene' ? form.submit() : void saveOrder()}>Retry</Button>} />}
    <div className={styles.columns}>
      <aside className={styles.storyboard} aria-label="Scene storyboard">
        <h2>Scene storyboard</h2><p>Overview pinned · {scenes.filter(item => !item.pinned).length} scenes</p>
        <p className={styles.hint}><HolderOutlined /> Drag to reorder · Overview stays first</p>
        {!scenes.length && <Empty description="No scenes yet. Add the overview to start this tour." />}
        <ol className={styles.list}>{scenes.map((item, index) => <li key={item.id} data-scene-id={item.id} className={[styles.scene, selected === item.id && !creating ? styles.selected : '', dropTarget === item.id ? styles.drop : '', dragged === item.id ? styles.dragging : ''].join(' ')}
          onDragOver={event => { if (!item.pinned && draggedId.current) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropTarget(item.id); } }}
          onDrop={event => { event.preventDefault(); const id = draggedId.current || event.dataTransfer.getData('text/plain'); if (id) move(id, item.id); }}>
          <button className={styles.grip} type="button" draggable={!item.pinned} disabled={item.pinned} aria-label={'Drag ' + item.title} onDragStart={event => { event.dataTransfer.setData('text/plain', item.id); event.dataTransfer.effectAllowed = 'move'; draggedId.current = item.id; setDragged(item.id); }} onDragEnd={() => { draggedId.current = null; setDragged(null); setDropTarget(null); }}><HolderOutlined /></button>
          <button className={styles.sceneButton} type="button" aria-current={selected === item.id && !creating ? 'true' : undefined} onClick={() => openScene(item)}>
            <span className={styles.thumbnail} aria-hidden="true">{item.materials.find(material => material.type === 'image') ? <Image src={item.materials.find(material => material.type === 'image')!.url} alt="" width={80} height={74} unoptimized /> : index === 0 ? 'Overview' : String(index).padStart(2, '0')}</span>
            <span><strong>{item.pinned ? 'Overview' : 'Scene ' + String(index).padStart(2, '0')}</strong><span>{item.title}</span><small><SoundOutlined /> {formatDuration(item.duration)}</small><small>{item.pinned ? 'Pinned overview' : item.model === 'interior' ? 'Interior model' : 'Exterior world'}</small></span>
          </button>
          {!item.pinned && <div className={styles.orderButtons}><Button size="small" aria-label={'Move ' + item.title + ' up'} icon={<ArrowUpOutlined />} disabled={index === 1} onClick={() => move(item.id, scenes[index - 1].id)} /><Button size="small" aria-label={'Move ' + item.title + ' down'} icon={<ArrowDownOutlined />} disabled={index === scenes.length - 1} onClick={() => move(item.id, scenes[index + 1].id)} /></div>}
          {dropTarget === item.id && <span className={styles.dropLabel}>Drop here</span>}
        </li>)}</ol>
        <Button block icon={<PlusOutlined />} onClick={() => confirmNavigation(() => { setCreating(true); loadForm(); })}>Add scene</Button>
        <p className={styles.hint}>Use the up/down buttons with a keyboard or on a touch screen.</p>
      </aside>
      <section className={styles.editor} aria-label="Scene information">
        {!scene && !creating ? <Empty description="Select Add scene to create the first scene." /> : <>
        <div className={styles.sectionHeading}><p>{creating ? 'NEW SCENE' : scene?.pinned ? 'OVERVIEW / SCENE INFORMATION' : 'SCENE / SCENE INFORMATION'}</p><Button disabled title="3D Studio is a separate authoring feature and is not connected in this mock.">Open in 3D Studio</Button></div>
        <h2>{creating ? 'Add scene' : scene?.title}</h2><p>Configure content, model source and guide stories for the selected scene.</p>
        <Form form={form} layout="vertical" initialValues={initialScenes.current[1] || initialScenes.current[0] || EMPTY_VALUES} onFinish={save} onValuesChange={() => setDirty(true)}>
          <div className={styles.formGrid}>
            <Form.Item label="Scene name" name="title" rules={[{ required: true, whitespace: true, message: 'Enter a scene name.' }, { max: 120, message: 'Use no more than 120 characters.' }]}><Input maxLength={120} /></Form.Item>
            <Form.Item label="Slug" name="slug" rules={[{ required: true, message: 'Enter a slug.' }, { pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, message: 'Use lowercase letters, numbers and single hyphens.' }, { max: 120 }]}><Input maxLength={120} /></Form.Item>
          </div>
          <Form.Item label="Scene description" name="description"><Input.TextArea rows={3} maxLength={2000} showCount /></Form.Item>
          <Form.Item label="Estimated duration (seconds)" name="duration" rules={[{ required: true, type: 'integer', min: 1, max: 3600, message: 'Enter 1 to 3600 seconds.' }]}><InputNumber min={1} max={3600} precision={0} /></Form.Item>
          <div className={styles.formGrid}>
            <div className={styles.soft}><Form.Item label="Model source" name="model"><Radio.Group optionType="button" buttonStyle="solid" options={[{ label: 'Exterior World', value: 'exterior' }, { label: 'Interior Model', value: 'interior' }]} /></Form.Item></div>
            <div className={styles.soft}><Form.Item label="Ambient audio" name="ambient"><Radio.Group optionType="button" buttonStyle="solid" options={[{ label: 'Main ambient', value: 'main' }, { label: 'Alt ambient', value: 'alternate' }]} /></Form.Item></div>
          </div>
          <div className={styles.sectionHeading}><h3>AI Guide stories</h3><Button onClick={() => setQuestion(true)}>+ Add question</Button></div>
          <div className={styles.formGrid}>{draftQuestions.length ? draftQuestions.map((item, index) => <div className={styles.soft} key={index}><strong>{item}</strong><p>Guide question · Mock content</p><Button type="text" onClick={() => { setDraftQuestions(current => current.filter((_, i) => i !== index)); setDirty(true); }}>Remove question {index + 1}</Button></div>) : <p>No guide questions yet.</p>}</div>
          <div className={styles.sectionHeading}><h3>Scene materials</h3><label className={styles.upload}>+ Add materials<input aria-label="Add materials" type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" onChange={event => { addFiles(event.target.files); event.target.value = ''; }} /></label></div>
          <div className={styles.dropzone} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }} onDrop={event => { event.preventDefault(); addFiles(event.dataTransfer.files); }}>
            <p>Drop images or videos here · JPG, PNG, WebP, MP4, WebM · Up to 50 MB per file</p>
            <div className={styles.materials}>{draftMaterials.map(material => <div className={styles.material} key={material.id}>
              {material.type === 'image' ? <Image src={material.url} alt={material.name} width={300} height={170} unoptimized /> : <video src={material.url} controls preload="metadata" aria-label={material.name} />}
              <p>{material.name}</p><Button onClick={() => { setDraftMaterials(current => current.filter(item => item.id !== material.id)); setDirty(true); }}>Remove {material.name}</Button>
            </div>)}</div>
            {!draftMaterials.length && <Empty description="No scene materials. Add a file for a local preview." />}
          </div>
          <footer className={styles.footer}><span>{dirty ? 'Unsaved scene changes' : 'Mock data · Scene API pending'}</span><div className={styles.actions}><Button disabled={!dirty && !creating} onClick={() => confirmNavigation(() => { setCreating(false); loadForm(scene); })}>Cancel changes</Button><Button aria-label="Save scene" className={styles.primary} htmlType="submit" loading={saving === 'scene'} disabled={saving !== null}>Save scene</Button></div></footer>
        </Form></>}
      </section>
    </div>
    {process.env.NODE_ENV === 'development' && <details className={styles.mockTools}><summary>Mock testing tools</summary><label><input type="checkbox" checked={failNextSave} onChange={event => setFailNextSave(event.target.checked)} /> Simulate next save failure</label><p>This affects only the next mock scene or order save. Retry keeps your changes.</p></details>}
    <Modal open={pending !== null} title="Discard unsaved changes?" okText="Discard changes" cancelText="Keep editing" onCancel={() => setPending(null)} onOk={() => { const action = pending; setPending(null); action?.(); }}><p>Your unsaved changes will be discarded.</p></Modal>
    <Modal open={question} title="Add AI Guide question" okText="Add question" cancelText="Cancel" onCancel={() => { setQuestion(false); setNewQuestion(''); }} onOk={() => { if (!newQuestion.trim()) return; setDraftQuestions(current => [...current, newQuestion.trim()]); setDirty(true); setNewQuestion(''); setQuestion(false); }} okButtonProps={{ disabled: !newQuestion.trim() }}><Input aria-label="Guide question" value={newQuestion} maxLength={250} onChange={event => setNewQuestion(event.target.value)} /></Modal>
    <Modal open={preview} title={'Preview Draft · ' + tour.title} onCancel={() => setPreview(false)} footer={<Button onClick={() => setPreview(false)}>Close</Button>}><ol>{scenes.map(item => <li key={item.id}>{item.title} · {formatDuration(item.duration)}</li>)}</ol><p>Storyboard preview only. The 3D player is outside this mock workspace.</p></Modal>
  </div>;
}
