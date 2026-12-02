import Image from 'next/image';
import { Button, Progress } from 'antd';
import { FileImageOutlined, VideoCameraOutlined, SoundOutlined, CodeSandboxOutlined } from '@ant-design/icons';
import { ASSET_SLOTS, type Asset, type AssetKey } from './heritage-data';
import styles from './heritage-manager.module.css';

export default function HeritageAssetCard({ assetKey, asset, validationMessage, onChoose, onRemove }: {
  assetKey: AssetKey; asset?: Asset; validationMessage?: string; onChoose: (file: File) => void; onRemove: () => void;
}) {
  const slot = ASSET_SLOTS.find(item => item.key === assetKey)!;
  return <section className={styles.assetCard} aria-label={slot.label} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) onChoose(file); }}>
    <div className={styles.cardHeading}><h3>{slot.label} · {slot.technical}{slot.required ? ' *' : ''}</h3><span className={asset?.status === 'error' ? styles.errorBadge : asset?.status === 'ready' ? styles.successBadge : styles.warningBadge}>{asset?.status === 'error' ? 'Invalid file' : asset?.status === 'uploading' ? 'Reading / sample upload' : asset?.status === 'ready' ? 'Ready' : 'No file'}</span></div>
    {asset ? <div className={styles.assetBody}>
      <div className={styles.assetPreview}>
      {asset.url && asset.status === 'ready' && slot.kind !== 'model' ? slot.kind === 'image' ? <Image className={styles.assetImage} src={asset.url} alt={slot.label + ' preview'} width={300} height={180} unoptimized /> : slot.kind === 'video' ? <video className={styles.assetImage} src={asset.url} controls muted preload="metadata" aria-label={slot.label + ' preview'} /> : <audio className={styles.audio} src={asset.url} controls preload="metadata" aria-label={slot.label + ' preview'} /> : <div className={styles.assetPlaceholder} aria-hidden="true">{slot.kind === 'image' ? <FileImageOutlined /> : slot.kind === 'video' ? <VideoCameraOutlined /> : slot.kind === 'audio' ? <SoundOutlined /> : <CodeSandboxOutlined />}</div>}
      </div><div className={styles.assetInfo}><p className={styles.filename}>{asset.name}</p><p>{(asset.size / 1024 / 1024).toFixed(2)} MB{!asset.url ? ' · Sample metadata only' : ' · Local preview'}</p>
      {asset.status === 'uploading' && <Progress percent={asset.progress || 0} size="small" />}
      {asset.error && <p className={styles.errorText} role="alert">{asset.error}</p>}
      </div></div> : <p>Drop a file here or choose one below.</p>}
    {validationMessage && <p className={styles.errorText} role="alert">{validationMessage}</p>}
    <div className={styles.actions}><label className={styles.filePicker}>{asset ? 'Replace file' : 'Choose file'}<input type="file" aria-label={'Choose ' + slot.label} accept={slot.extensions.map(extension => '.' + extension).join(',')} onChange={event => { const file = event.target.files?.[0]; if (file) onChoose(file); event.target.value = ''; }} /></label>{asset && <Button onClick={onRemove}>{asset.status === 'uploading' ? 'Cancel upload' : 'Remove file'}</Button>}</div>
    <p className={styles.helper}>{slot.extensions.join(' / ').toUpperCase()} · Up to {slot.maxMB} MB{slot.kind === 'model' ? ' · GLB · 1 unit = 1 metre · Draco/KTX2 recommended' : ''}</p>
  </section>;
}
