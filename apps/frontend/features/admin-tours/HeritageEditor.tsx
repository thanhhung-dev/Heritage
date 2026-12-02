'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Form, Input, InputNumber, Modal, Select } from 'antd';
import { ArrowLeftOutlined, EnvironmentOutlined } from '@ant-design/icons';
import HeritageAssetCard from './HeritageAssetCard';
import { ASSET_SLOTS, publishIssues, slugify, validateAsset, type Heritage, type AssetKey } from './heritage-data';
import styles from './heritage-manager.module.css';

export default function HeritageEditor({ initial, existing, onSave, onBack, onDirtyChange, registerUrl, initialTab = 'general' }: {
  initial: Heritage; existing: Heritage[]; onSave: (record: Heritage) => void; onBack: () => void; onDirtyChange?: (dirty: boolean) => void; registerUrl: (url: string) => void; initialTab?: 'general' | 'media';
}) {
  const [draft, setDraft] = useState<Heritage>(() => ({ ...initial, assets: { ...initial.assets }, languages: [...initial.languages] }));
  const [tab, setTab] = useState(initialTab);
  const [dirty, setDirty] = useState(false);
  const [assetValidationAttempted, setAssetValidationAttempted] = useState(false);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  const [discard, setDiscard] = useState(false);
  const [notice, setNotice] = useState('');
  const [form] = Form.useForm();
  const jobs = useRef(new Map<AssetKey, symbol>());
  const alive = useRef(true);
  useEffect(() => { const activeJobs = jobs.current; alive.current = true; return () => { alive.current = false; activeJobs.clear(); }; }, []);
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const linkClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey && !window.confirm('Discard unsaved heritage changes?')) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener('beforeunload', beforeUnload); document.addEventListener('click', linkClick, true);
    return () => { window.removeEventListener('beforeunload', beforeUnload); document.removeEventListener('click', linkClick, true); };
  }, [dirty]);
  const issues = publishIssues(draft);
  const requiredFields = ['title', 'slug', 'headline', 'description', 'region', 'lat', 'lng', 'languages', 'launchDate'];
  const assetValidationMessage = (key: AssetKey) => {
    if (!assetValidationAttempted) return undefined;
    const slot = ASSET_SLOTS.find(item => item.key === key)!;
    const asset = draft.assets[key];
    if (asset?.status === 'error') return undefined;
    if (asset?.status === 'uploading') return 'Wait for this file to finish processing.';
    return slot.required && asset?.status !== 'ready' ? `${slot.label} is required before publishing.` : undefined;
  };
  function back() { if (dirty) setDiscard(true); else onBack(); }
  async function chooseFile(key: AssetKey, file: File) {
    const job = Symbol(key); jobs.current.set(key, job); setDirty(true);
    const error = validateAsset(file, key);
    if (error) { setDraft(current => ({ ...current, assets: { ...current.assets, [key]: { name: file.name, size: file.size, status: 'error', error } } })); return; }
    setDraft(current => ({ ...current, assets: { ...current.assets, [key]: { name: file.name, size: file.size, status: 'uploading', progress: 0 } } }));
    try {
      if (key === 'exterior' || key === 'interior') {
        const header = await file.slice(0, 12).arrayBuffer();
        const signature = new Uint8Array(header, 0, Math.min(4, header.byteLength));
        if (header.byteLength < 12 || file.size < 20 || String.fromCharCode(...signature) !== 'glTF' || new DataView(header).getUint32(4, true) !== 2 || new DataView(header).getUint32(8, true) !== file.size) throw new Error('GLB header check failed. Choose a binary glTF 2 model.');
      }
      if (!alive.current || jobs.current.get(key) !== job) return;
      const url = URL.createObjectURL(file); registerUrl(url);
      setDraft(current => ({ ...current, assets: { ...current.assets, [key]: { name: file.name, size: file.size, status: 'ready', url } } }));
      setNotice('Local file selected. Save the draft to keep it in this page session.');
    } catch (failure) {
      if (!alive.current || jobs.current.get(key) !== job) return;
      setDraft(current => ({ ...current, assets: { ...current.assets, [key]: { name: file.name, size: file.size, status: 'error', error: failure instanceof Error ? failure.message : 'Unable to read this file.' } } }));
    }
  }
  function removeFile(key: AssetKey) {
    jobs.current.delete(key); setDirty(true);
    setDraft(current => { const assets = { ...current.assets }; delete assets[key]; return { ...current, assets }; });
  }
  async function save(publish: boolean) {
    try { await form.validateFields(publish ? requiredFields : ['title', 'slug']); } catch { setTab('general'); setNotice(publish ? 'Complete the highlighted fields before publishing.' : 'Enter a title and a valid, unique slug before saving.'); return; }
    if (existing.some(item => item.id !== draft.id && item.slug === draft.slug)) { form.setFields([{ name: 'slug', errors: ['This slug is already used by another heritage.'] }]); setTab('general'); return; }
    if (publish) setAssetValidationAttempted(true);
    if (publish && issues.length) { setTab('media'); setNotice('Review the highlighted assets before publishing.'); return; }
    const next: Heritage = { ...draft, id: draft.id || crypto.randomUUID(), title: draft.title.trim(), status: publish ? 'Published' : 'Draft', updated: new Date().toISOString().slice(0, 10) };
    setDraft(next); setDirty(false); setNotice(publish ? 'Heritage published in the mock library.' : 'Draft saved in the mock library.'); onSave(next);
  }
  const field = (label: string, name: string, required = false, maxLength = 120) => <Form.Item label={label} name={name} rules={[{ required, whitespace: true, message: 'Enter ' + label.toLowerCase() + '.' }, { max: maxLength }]}><Input maxLength={maxLength} /></Form.Item>;
  return <div className={styles.manager} lang="en">
    <header className={styles.header}><div><Button className={styles.backButton} icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={back}>Back to heritage list</Button><p>Heritage Tours / {draft.id ? 'Edit heritage' : 'Create heritage'}</p><h1>{draft.title || 'Create new heritage'}</h1></div><span className={styles.warningBadge}>{draft.status}</span><span>{dirty ? 'Unsaved changes' : 'Saved / mock data'}</span><Button onClick={back}>Cancel</Button><Button onClick={() => void save(false)}>Save draft</Button><Button className={styles.primary} onClick={() => void save(true)}>Publish</Button></header>
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    <div className={styles.tabs} role="tablist" aria-label="Heritage editor"><button type="button" role="tab" aria-selected={tab === 'general'} onClick={() => setTab('general')}>General information</button><button type="button" role="tab" aria-selected={tab === 'media'} onClick={() => setTab('media')}>Media & 3D · {Object.keys(draft.assets).length} assets</button><span>* Required for publishing</span></div>
    <Form form={form} layout="vertical" initialValues={draft} onValuesChange={(values) => {
      setDirty(true); const next = { ...draft, ...values };
      if ('title' in values && !draft.id && (!draft.slug || draft.slug === slugify(draft.title))) { next.slug = slugify(values.title); form.setFieldValue('slug', next.slug); }
      setDraft(next);
    }}>
      <div hidden={tab !== 'general'} role="tabpanel" aria-label="General information">
        <div className={styles.twoColumns}>
          <div>
            <section className={styles.panel}><h2>{draft.id ? 'Heritage information' : 'Start with the story of your heritage'}</h2><p>Write an introduction. You can finish the remaining fields in a draft.</p>
              {field('Title', 'title', true)}
              <Form.Item label="Slug" name="slug" rules={[{ required: true, message: 'Enter a slug.' }, { pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, message: 'Use lowercase letters, numbers and single hyphens.' }, { max: 120 }]}><Input maxLength={120} /></Form.Item><p className={styles.helper}>Preview: /heritage/{draft.slug || 'your-heritage-slug'}</p>
              {field('Tagline', 'tagline')}<Form.Item label="Headline" name="headline" rules={[{ required: true, whitespace: true, message: 'Enter a headline.' }, { max: 120 }]}><Input maxLength={120} /></Form.Item>
              <Form.Item label="Description" name="description" rules={[{ required: true, whitespace: true, message: 'Enter a description.' }]}><Input.TextArea rows={5} maxLength={5000} showCount /></Form.Item>
            </section>
            {!draft.id ? <section className={styles.editorial}><h2>Before publishing</h2><ul className={styles.prepublishList}><li>Valid title, headline, and description</li><li>Languages selected</li><li>Cover image, splash image, and two GLB models</li><li>Launch date set</li></ul><p>Your heritage is not public yet. Save a draft to continue editing later.</p></section> : <section className={styles.editorial}><h2>Editorial guidelines</h2><p>Keep content concise, accurate, and backed by verifiable sources.<br />Images and illustrative models do not replace historical evidence.<br />Drafts are visible only to the administration team.</p></section>}
          </div>
          <div>
            <section className={styles.panel}><h2>Heritage location</h2><Form.Item label="Region" name="region" rules={[{ required: true, message: 'Select a region.' }]}><Select allowClear placeholder="Select region" options={['Northern', 'Central', 'Southern'].map(value => ({ value, label: value }))} /></Form.Item>
              <div className={styles.coordinates}><Form.Item label="Latitude" name="lat" rules={[{ required: true, type: 'number', message: 'Enter a latitude.' }, { type: 'number', min: -90, max: 90, message: 'Enter a latitude between -90 and 90.' }]}><InputNumber min={-90} max={90} /></Form.Item><Form.Item label="Longitude" name="lng" rules={[{ required: true, type: 'number', message: 'Enter a longitude.' }, { type: 'number', min: -180, max: 180, message: 'Enter a longitude between -180 and 180.' }]}><InputNumber min={-180} max={180} /></Form.Item><Form.Item label="Map zoom" name="zoom"><InputNumber min={1} max={22} precision={0} /></Form.Item></div>
              <div className={styles.map} aria-label="Illustrative map"><EnvironmentOutlined /><strong>{draft.title || 'Heritage pin'}</strong><p>{draft.lat !== null && draft.lng !== null ? draft.lat + ', ' + draft.lng : 'Enter coordinates to position the pin.'}</p><small>Illustrative map · No live map service connected</small></div>
            </section>
            <section className={styles.panel}><h2>Languages & publishing</h2><Form.Item label="Languages" name="languages" rules={[{ validator: (_, value: string[] | undefined) => value?.length ? Promise.resolve() : Promise.reject(new Error('Select at least one language.')) }]}><Checkbox.Group options={['Vietnamese', 'English']} /></Form.Item><div className={styles.twoFields}><Form.Item label="Publish state"><Input readOnly value={draft.status} /></Form.Item><Form.Item label="Launch date" name="launchDate" rules={[{ required: true, message: 'Choose a launch date.' }, { validator: (_, value: string | undefined) => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value) ? Promise.resolve() : Promise.reject(new Error('Enter a valid launch date.')) }]}><Input type="date" /></Form.Item></div></section>
            {!draft.id && <section className={styles.panel}><h2>Prepare the cover and model</h2><p>Add the first files here. Other assets are available in Media & 3D.</p><div className={styles.twoFields}>{(['card', 'exterior'] as AssetKey[]).map(key => <HeritageAssetCard key={key} assetKey={key} asset={draft.assets[key]} validationMessage={assetValidationMessage(key)} onChoose={file => void chooseFile(key, file)} onRemove={() => removeFile(key)} />)}</div></section>}
          </div>
        </div>
      </div>
      <div hidden={tab !== 'media'} role="tabpanel" aria-label="Media and 3D assets"><div className={styles.assetGrid}>{[ASSET_SLOTS.slice(0, 4), ASSET_SLOTS.slice(4)].map((slots, index) => <div className={styles.assetColumn} key={index}>{slots.map(slot => <HeritageAssetCard key={slot.key} assetKey={slot.key} asset={draft.assets[slot.key]} validationMessage={assetValidationMessage(slot.key)} onChoose={file => void chooseFile(slot.key, file)} onRemove={() => removeFile(slot.key)} />)}</div>)}</div><section className={styles.softPanel}><h2>Clear sources, lighter experiences</h2><p>Confirm usage rights before publishing. WebP images, Draco models and KTX2 textures are recommended. Files are local previews only; no upload or optimization service is connected.</p></section></div>
    </Form>
    <Modal open={discard} title="Discard unsaved heritage changes?" okText="Discard changes" cancelText="Keep editing" onCancel={() => setDiscard(false)} onOk={onBack}><p>Your unsaved metadata and file selections will be discarded.</p></Modal>
  </div>;
}
