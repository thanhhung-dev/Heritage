'use client';
import { useState } from 'react';
import type { AudioTrackItem, HeritageAdminItem, StudioHotspotItem, TourSceneItem } from '../content-adapter';
import styles from './studio.module.css';
interface Props {
  heritage: HeritageAdminItem;
  scene: TourSceneItem;
  hotspots: StudioHotspotItem[];
  audioTracks: AudioTrackItem[];
  onBackToEditor: () => void;
}
export default function DraftPreviewPanel({ heritage, scene, onBackToEditor }: Props) {
  const [mobile, setMobile] = useState(false);
  const [revision, setRevision] = useState(0);
  const url = `/content/${encodeURIComponent(heritage.slug)}/s${scene.sequence + 1}?adminPreviewScene=${scene.id}`;
  return <section className={styles['panel-workspace']}>
    <div className={styles['preview-banner']}>
      <div><strong>Admin preview</strong><p>Displays the last saved database version. Save Studio before refreshing this preview.</p></div>
      <div>
        <button type="button" className={styles['btn']} onClick={() => setMobile(value => !value)}>{mobile ? 'Desktop' : 'Mobile'}</button>
        <button type="button" className={styles['btn']} onClick={() => setRevision(value => value + 1)}>Refresh saved preview</button>
        <button type="button" className={styles['btn']} onClick={onBackToEditor}>Back to editor</button>
      </div>
    </div>
    <iframe key={revision} title={`Saved preview: ${heritage.title} / ${scene.title}`} src={url}
      allow="autoplay; fullscreen" style={{ width: mobile ? 'min(390px, 100%)' : '100%', height: mobile ? 844 : 680, border: 0, display: 'block', margin: '16px auto' }} />
  </section>;
}
