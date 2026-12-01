'use client';

import { useState } from 'react';
import {
  formatVttTime,
  type AudioTrackItem,
  type HeritageAdminItem,
  type StudioHotspotItem,
  type TourSceneItem,
} from '../content-adapter';
import styles from './studio.module.css';

interface DraftPreviewPanelProps {
  heritage: HeritageAdminItem;
  scene: TourSceneItem;
  hotspots: StudioHotspotItem[];
  audioTracks: AudioTrackItem[];
  onBackToEditor: () => void;
}

export default function DraftPreviewPanel({
  heritage,
  scene,
  hotspots,
  audioTracks,
  onBackToEditor,
}: DraftPreviewPanelProps) {
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [selectedHotspot, setSelectedHotspot] = useState<StudioHotspotItem | null>(hotspots[0] ?? null);
  const [chatInput, setChatInput] = useState('');
  const [messages, setMessages] = useState<{ role: 'ai' | 'user'; text: string }[]>([
    {
      role: 'ai',
      text: `Xin chào! Tôi sẽ đồng hành cùng bạn khám phá ${scene.title}. Bạn muốn tìm hiểu về kiến trúc hay lịch sử?`,
    },
  ]);

  const activeTrack = audioTracks[0] ?? null;
  const activeCue = activeTrack?.cues[1] ?? activeTrack?.cues[0] ?? null;

  function sendPreviewChat() {
    if (!chatInput.trim()) return;
    const question = chatInput.trim();
    setMessages(prev => [
      ...prev,
      { role: 'user', text: question },
      {
        role: 'ai',
        text: `[Draft Simulation] Câu trả lời AI Guide cho “${question}” sẽ được lấy từ GraphRAG khi kết nối Backend.`,
      },
    ]);
    setChatInput('');
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className={styles['preview-banner']}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <strong style={{ color: '#fa500f' }}>DRAFT PREVIEW — UNPUBLISHED</strong>
          <span style={{ opacity: 0.75 }}>Admin only · {heritage.title} · {scene.code} {scene.title}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`${styles['vp-btn']} ${device === 'desktop' ? styles['vp-btn-active'] : ''}`}
            onClick={() => setDevice('desktop')}
          >
            Desktop · 1440 / full
          </button>
          <button
            type="button"
            className={`${styles['vp-btn']} ${device === 'mobile' ? styles['vp-btn-active'] : ''}`}
            onClick={() => setDevice('mobile')}
          >
            Mobile · 390 × 844
          </button>
          <button type="button" className={styles['vp-btn']} onClick={onBackToEditor}>
            Back to editor
          </button>
        </div>
      </div>

      <div className={styles['preview-device-wrap']}>
        {device === 'desktop' ? (
          <div className={styles['preview-desktop']}>
            <div className={styles['viewport-stage']} style={{ minHeight: 580 }}>
              <div className={styles['vp-hud-top']}>
                <div className={styles['vp-pill']}>
                  <strong>HERITAGE</strong> · {heritage.title} · Tour tương tác · VI
                </div>
                <div className={styles['vp-pill']}>
                  {scene.code} · {scene.title} · Visual simulation
                </div>
              </div>

              <div className={styles['vp-center-sim']}>
                <div className={styles['stage-wireframe']}>
                  <div className={styles['stage-grid']} />
                  {hotspots.map((hs, i) => (
                    <button
                      key={hs.id}
                      type="button"
                      className={styles['hotspot-pin']}
                      style={{
                        border: 0,
                        cursor: 'pointer',
                        left: `${24 + i * 24}%`,
                        top: `${36 + (i % 2) * 20}%`,
                      }}
                      onClick={() => setSelectedHotspot(hs)}
                      title={hs.title}
                    >
                      {i + 1}
                    </button>
                  ))}
                  {selectedHotspot && (
                    <div
                      style={{
                        position: 'absolute',
                        bottom: 14,
                        left: 14,
                        right: 14,
                        background: 'rgba(15,18,24,0.9)',
                        border: '1px solid rgba(255,255,255,0.16)',
                        borderRadius: 10,
                        padding: '10px 14px',
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        0{selectedHotspot.sort_order} · {selectedHotspot.title}
                      </div>
                      <div style={{ fontSize: 12, opacity: 0.82, marginTop: 4 }}>
                        {selectedHotspot.popup_text}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {activeCue && (
                  <div className={styles['vp-pill']} style={{ textAlign: 'center' }}>
                    {activeCue.text_vi}
                  </div>
                )}
                <div className={styles['vp-pill']} style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>▶ Thuyết minh · {scene.title}</span>
                  <span>
                    00:06 / {formatVttTime(activeTrack?.duration_sec ?? scene.duration_seconds)} · 1x · CC
                  </span>
                </div>
              </div>
            </div>

            <aside className={styles['preview-chat']}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 15 }}>AI Tour Guide</div>
                <small style={{ color: '#9ca3af' }}>Hướng dẫn viên di sản</small>
              </div>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto' }}>
                {messages.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`${styles['chat-bubble']} ${
                      msg.role === 'user' ? styles['chat-bubble-user'] : ''
                    }`}
                  >
                    {msg.text}
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className={styles['input']}
                  placeholder="Hỏi về di sản này..."
                  value={chatInput}
                  onChange={e => setChatInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') sendPreviewChat();
                  }}
                />
                <button type="button" className={`${styles['btn']} ${styles['btn-primary']}`} onClick={sendPreviewChat}>
                  Gửi
                </button>
              </div>
            </aside>
          </div>
        ) : (
          <div className={styles['preview-mobile-shell']}>
            <div className={styles['preview-phone']}>
              <div className={styles['phone-status']}>
                <span>9:41</span>
                <span>{heritage.title}</span>
                <span>5G</span>
              </div>
              <div style={{ flex: 1, position: 'relative', padding: 14, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: 'radial-gradient(circle at 50% 35%, #2a313e 0%, #13161b 80%)' }}>
                <div className={styles['vp-pill']}>
                  {scene.code} · {scene.title}
                </div>
                <div className={styles['stage-wireframe']} style={{ height: 220 }}>
                  <div className={styles['stage-grid']} />
                  {hotspots.slice(0, 3).map((hs, i) => (
                    <span
                      key={hs.id}
                      className={styles['hotspot-pin']}
                      style={{ left: `${22 + i * 28}%`, top: `${42 + (i % 2) * 16}%` }}
                    >
                      {i + 1}
                    </span>
                  ))}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {activeCue && <div className={styles['vp-pill']}>{activeCue.text_vi}</div>}
                  <div className={styles['vp-pill']} style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>▶ Thuyết minh</span>
                    <span>00:06 / {formatVttTime(activeTrack?.duration_sec ?? 30)} · CC</span>
                  </div>
                  <div className={styles['vp-pill']}>
                    <strong>AI Tour Guide</strong> · Hỏi hướng dẫn viên…
                  </div>
                </div>
              </div>
            </div>

            <div className={styles['card']}>
              <small style={{ color: '#928f86', fontWeight: 600 }}>MOBILE PREVIEW</small>
              <h3 className={styles['inspector-title']}>{scene.title}, in your hand</h3>
              <p style={{ margin: 0, color: '#615f57', fontSize: 13 }}>
                Chế độ mô phỏng di động (touch-first) cho cùng phân cảnh bản nháp chưa xuất bản.
              </p>
              <div className={styles['section-box']}>
                <div><strong>Viewport:</strong> 390 × 844 px</div>
                <div><strong>Narration:</strong> Vietnamese · {formatVttTime(activeTrack?.duration_sec ?? 30)}</div>
                <div><strong>Caption sync:</strong> {activeCue ? 'Đã đồng bộ' : 'Chưa có phụ đề'}</div>
                <div><strong>Trạng thái:</strong> Admin only · Not visible to visitors</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
