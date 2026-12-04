'use client';

import type {
  StudioCameraConfig,
  StudioEnvironmentConfig,
  StudioExploreAreaConfig,
  Vector3Tuple,
} from '../content-adapter';
import styles from './studio.module.css';
import StudioNumberField from './StudioNumberField';
import { setStudioBounds, studioBoundsGeometry } from './studio-bounds';

export type StudioInspectorTab = 'camera_ab' | 'camera_path' | 'environment' | 'explore';

interface StudioInspectorProps {
  activeTab: StudioInspectorTab;
  onCaptureStart?: () => void;
  onUploadEnvironment?: (file: File) => void;
  assetBusy?: boolean;
  onFitExplore?: () => void;
  onCaptureExplore?: () => void;
  camera: StudioCameraConfig;
  environment: StudioEnvironmentConfig;
  exploreArea: StudioExploreAreaConfig;
  onChangeCamera: (next: StudioCameraConfig) => void;
  onChangeEnvironment: (next: StudioEnvironmentConfig) => void;
  onChangeExploreArea: (next: StudioExploreAreaConfig) => void;
}

function Vec3Editor({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Vector3Tuple;
  onChange: (next: Vector3Tuple) => void;
}) {
  return (
    <div className={styles['field']}>
      <label>{label}</label>
      <div className={styles['vec3-grid']}>
        {(['x', 'y', 'z'] as const).map(axis => (
          <div key={axis} className={styles['field']}>
            <label>{axis.toUpperCase()}</label>
            <input
              type="number"
              step="0.1"
              className={styles['input']}
              value={value[axis]}
              onChange={event =>
                onChange({ ...value, [axis]: Number(event.target.value) || 0 })
              }
            />
          </div>
        ))}
      </div>
    </div>
  );
}

const SKY_PRESETS: { id: StudioEnvironmentConfig['sky_preset']; label: string; desc: string }[] = [
  { id: 'morning_hue', label: 'Sáng sớm Huế', desc: 'Ánh nắng nhẹ · 38°' },
  { id: 'golden_hour', label: 'Golden Hour', desc: 'Hoàng hôn ấm · 18°' },
  { id: 'overcast_mist', label: 'Sương mù dịu', desc: 'Ánh sáng tán xạ' },
  { id: 'night_lantern', label: 'Đêm đèn lồng', desc: 'Đèn lồng cung đình' },
];

export default function StudioInspector({
  activeTab,
  onCaptureStart,
  onUploadEnvironment,
  assetBusy,
  onFitExplore,
  onCaptureExplore,
  camera,
  environment,
  exploreArea,
  onChangeCamera,
  onChangeEnvironment,
  onChangeExploreArea,
}: StudioInspectorProps) {
  if (activeTab === 'camera_ab') {
    return (
      <aside className={styles['inspector']}>
        <div className={styles['inspector-head']}>
          <h2 className={styles['inspector-title']}>Camera A → B</h2>
          <span className={styles['live-pill']}>Xem trực tiếp</span>
        </div>

        <div className={styles['section-box']}>
          <div className={styles['section-label']}>A · Góc đầu (Start pose)</div>
          <Vec3Editor
            label="Position (m)"
            value={camera.start_pos}
            onChange={start_pos => onChangeCamera({ ...camera, start_pos })}
          />
          <Vec3Editor
            label="Target (m)"
            value={camera.start_target}
            onChange={start_target => onChangeCamera({ ...camera, start_target })}
          />
          <button
            type="button"
            className={`${styles['btn']} ${styles['btn-xs']}`}
            onClick={onCaptureStart}
            disabled={!onCaptureStart}
          >
            ◎ Lấy góc đầu A từ camera hiện tại
          </button>
        </div>

        <div className={styles['section-box']}>
          <div className={styles['section-label']}>B · Góc cuối (End pose)</div>
          <Vec3Editor
            label="Position (m)"
            value={camera.end_pos}
            onChange={end_pos => onChangeCamera({ ...camera, end_pos })}
          />
          <Vec3Editor
            label="Target (m)"
            value={camera.end_target}
            onChange={end_target => onChangeCamera({ ...camera, end_target })}
          />
        </div>

        <div className={styles['section-box']}>
          <div className={styles['section-label']}>Chuyển động &amp; Ống kính</div>
          <div className={styles['vec3-grid']}>
            <div className={styles['field']}>
              <label>Thời lượng (s)</label>
              <input
                type="number"
                min={1}
                max={120}
                className={styles['input']}
                value={camera.duration_sec}
                onChange={event =>
                  onChangeCamera({ ...camera, duration_sec: Number(event.target.value) || 12 })
                }
              />
            </div>
            <div className={styles['field']}>
              <label>FOV (°)</label>
              <input
                type="number"
                min={20}
                max={100}
                className={styles['input']}
                value={camera.fov}
                onChange={event =>
                  onChangeCamera({ ...camera, fov: Number(event.target.value) || 45, start_fov: Number(event.target.value) || 45, end_fov: Number(event.target.value) || 45 })
                }
              />
            </div>
            <div className={styles['field']}>
              <label>Easing</label>
              <select
                className={styles['select']}
                value={camera.easing}
                onChange={event =>
                  onChangeCamera({
                    ...camera,
                    easing: event.target.value as StudioCameraConfig['easing'],
                  })
                }
              >
                <option value="easeInOut">Ease in-out</option>
                <option value="smoothstep">Smoothstep</option>
                <option value="linear">Linear</option>
              </select>
            </div>
          </div>
        </div>
      </aside>
    );
  }

  if (activeTab === 'camera_path') {
    const hasOverlapError = camera.keyframes.some(
      (kf, idx) => idx > 0 && kf.time_sec <= camera.keyframes[idx - 1].time_sec
    );
    return (
      <aside className={styles['inspector']}>
        <div className={styles['inspector-head']}>
          <h2 className={styles['inspector-title']}>Camera Path · Keyframes</h2>
          <button
            type="button"
            className={`${styles['btn']} ${styles['btn-xs']}`}
            onClick={() => {
              const lastTime = camera.keyframes[camera.keyframes.length - 1]?.time_sec ?? 0;
              onChangeCamera({
                ...camera,
                mode: 'keyframes',
                duration_sec: Math.max(camera.duration_sec,lastTime + 4),
                keyframes: [
                  ...camera.keyframes,
                  {
                    id: `kf-${Date.now()}`,
                    label: `Keyframe ${camera.keyframes.length + 1}`,
                    time_sec: camera.keyframes.length ? lastTime + 4 : 0,
                    position: { ...camera.start_pos },
                    target: { ...camera.start_target },
                    fov: camera.fov,
                    easing: 'easeInOut',
                  },
                ],
              });
            }}
          >
            + Keyframe
          </button>
        </div>

        <div className={styles['field']}>
          <label>Authored motion duration (seconds)</label><input aria-label="Authored motion duration" className={styles['input']} type="number" min="0.1" step="0.1" value={camera.duration_sec}
            onChange={event => onChangeCamera({...camera,duration_sec:Number(event.target.value)})} />
          <label><input type="checkbox" checked={camera.loop} disabled={camera.mode==='path'} onChange={event=>onChangeCamera({...camera,loop:event.target.checked})} /> Loop authored motion</label>
        </div>
        {hasOverlapError && (
          <div className={styles['warn-banner']}>
            ! Cần sửa 1 lỗi: Thời điểm keyframe phải tăng dần theo thời gian.
          </div>
        )}

        {camera.keyframes.map((kf, idx) => (
          <div key={kf.id} className={styles['keyframe-item']}>
            <div className={styles['keyframe-top']}>
              <span>
                #{String(idx + 1).padStart(2, '0')} · {kf.label}
              </span>
              {camera.keyframes.length > 2 && (
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-xs']}`}
                  onClick={() =>
                    onChangeCamera({
                      ...camera,
                      keyframes: camera.keyframes.filter(item => item.id !== kf.id),
                    })
                  }
                >
                  Xóa
                </button>
              )}
            </div>
            <div className={styles['vec3-grid']}>
              <div className={styles['field']}>
                <label>Time (s)</label>
                <input
                  type="number"
                  step="0.5"
                  className={styles['input']}
                  value={kf.time_sec}
                  onChange={event => {
                    const next = camera.keyframes.map(item =>
                      item.id === kf.id
                        ? { ...item, time_sec: Number(event.target.value) || 0 }
                        : item
                    );
                    onChangeCamera({ ...camera, keyframes: next });
                  }}
                />
              </div>
              <div className={styles['field']}>
                <label>FOV (°)</label>
                <input
                  type="number"
                  className={styles['input']}
                  value={kf.fov}
                  onChange={event => {
                    const next = camera.keyframes.map(item =>
                      item.id === kf.id ? { ...item, fov: Number(event.target.value) || 45 } : item
                    );
                    onChangeCamera({ ...camera, keyframes: next });
                  }}
                />
              </div>
              <div className={styles['field']}>
                <label>Easing</label>
                <select
                  className={styles['select']}
                  value={kf.easing}
                  onChange={event => {
                    const next = camera.keyframes.map(item =>
                      item.id === kf.id
                        ? { ...item, easing: event.target.value as StudioCameraConfig['easing'] }
                        : item
                    );
                    onChangeCamera({ ...camera, keyframes: next });
                  }}
                >
                  <option value="easeInOut">Ease in-out</option>
                  <option value="smoothstep">Smoothstep</option>
                  <option value="linear">Linear</option>
                </select>
              </div>
            </div>
          </div>
        ))}
      </aside>
    );
  }

  if (activeTab === 'environment') {
    return (
      <aside className={styles['inspector']}>
        <div className={styles['inspector-head']}>
          <h2 className={styles['inspector-title']}>Môi trường &amp; Bầu trời</h2>
          <span className={styles['live-pill']}>Xem trực tiếp</span>
        </div>

        <div className={styles['section-box']}>
          <div className={styles['section-label']}>Sky Preset</div>
          <div className={styles['field']}>
            <label>Environment source</label><select aria-label="Environment source" className={styles['select']} value={environment.sky_preset==='custom_hdri'?'hdr':'sky'}
              onChange={event=>onChangeEnvironment({...environment,sky_preset:event.target.value==='hdr'?'custom_hdri':'morning_hue'})}>
              <option value="sky">Procedural sky</option><option value="hdr">Custom Radiance HDRI</option>
            </select>
            <label>HDRI asset URL</label><input aria-label="HDRI asset URL" className={styles['input']} value={environment.hdri_url} placeholder="https://your-media-domain/storage/environment.hdr"
              onChange={event=>onChangeEnvironment({...environment,hdri_url:event.target.value,sky_preset:'custom_hdri'})} />
            <label>Upload .hdr (max 32 MiB, 4096 x 2048)<input aria-label="Upload HDRI" type="file" accept=".hdr" disabled={assetBusy || !onUploadEnvironment}
              onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)onUploadEnvironment?.(file);}} /></label>
          </div>
          <div className={styles['preset-grid']}>
            {SKY_PRESETS.map(preset => (
              <button
                key={preset.id}
                type="button"
                className={`${styles['preset-btn']} ${
                  environment.sky_preset === preset.id ? styles['preset-btn-active'] : ''
                }`}
                onClick={() =>
                  onChangeEnvironment({
                    ...environment,
                    sky_preset: preset.id,
                    sun_elevation: preset.id === 'golden_hour' ? 18 : preset.id === 'night_lantern' ? 4 : 38,
                    exposure: preset.id === 'golden_hour' ? 1.2 : preset.id === 'night_lantern' ? 0.72 : 1.05,
                    turbidity: preset.id === 'overcast_mist' ? 15 : 3.5,
                    rayleigh: preset.id === 'night_lantern' ? 0.2 : 2,
                    cloud_coverage: preset.id === 'overcast_mist' ? 0.8 : 0.25,
                    cloud_density: preset.id === 'overcast_mist' ? 0.65 : 0.2,
                  })
                }
              >
                <div>{preset.label}</div>
                <small style={{ opacity: 0.7 }}>{preset.desc}</small>
              </button>
            ))}
          </div>
        </div>

        <div className={styles['section-box']}>
          <div className={styles['section-label']}>Ánh sáng &amp; Mặt trời</div>
          <div className={styles['field']}>
            <label>Độ cao mặt trời (Elevation): {environment.sun_elevation}°</label>
            <input
              type="range"
              min={0}
              max={90}
              value={environment.sun_elevation}
              onChange={event =>
                  onChangeEnvironment({ ...environment, sun_elevation: Number(event.target.value) })
              }
            />
          </div>
          <div className={styles['field']}>
            <label>Góc phương vị (Azimuth): {environment.sun_azimuth}°</label>
            <input
              type="range"
              min={0}
              max={360}
              value={environment.sun_azimuth}
              onChange={event =>
                onChangeEnvironment({ ...environment, sun_azimuth: Number(event.target.value) })
              }
            />
          </div>
          <div className={styles['vec3-grid']}>
            <div className={styles['field']}>
              <label>Exposure</label>
              <input
                type="number"
                step="0.05"
                className={styles['input']}
                value={environment.exposure}
                onChange={event =>
                  onChangeEnvironment({ ...environment, exposure: Number(event.target.value) })
                }
              />
            </div>
            <div className={styles['field']}>
              <label>Ambient</label>
              <input
                type="number"
                step="0.05"
                className={styles['input']}
                value={environment.ambient_intensity}
                onChange={event =>
                  onChangeEnvironment({
                    ...environment,
                    ambient_intensity: Number(event.target.value),
                  })
                }
              />
            </div>
            <div className={styles['field']}>
              <label>Sương mù</label>
              <select
                className={styles['select']}
                value={environment.fog_enabled ? 'on' : 'off'}
                onChange={event =>
                  onChangeEnvironment({ ...environment, fog_enabled: event.target.value === 'on' })
                }
              >
                <option value="on">Bật</option>
                <option value="off">Tắt</option>
              </select>
            </div>
          </div>
        </div>
        <section className={styles['section-box']} aria-label="Khí quyển và mây">
          <h3 className={styles['section-label']}>Khí quyển &amp; Mây</h3>
          {([
            { key:'turbidity', label:'Turbidity', max:20, step:.1, fallback:10 },
            { key:'rayleigh', label:'Rayleigh', max:4, step:.1, fallback:2 },
            { key:'cloud_coverage', label:'Độ phủ mây', max:1, step:.01, fallback:0 },
            { key:'cloud_density', label:'Mật độ mây', max:1, step:.01, fallback:0 },
          ] as const).map(field => <label className={styles['field']} key={field.key}>{field.label} · {environment[field.key] ?? 'Kế thừa từ bầu trời đã lưu'}
            <input aria-label={field.label} type="range" min={0} max={field.max} step={field.step} value={environment[field.key] ?? field.fallback}
              onChange={event => onChangeEnvironment({ ...environment, [field.key]:Number(event.target.value) })} />
          </label>)}
          <button type="button" className={styles['btn']} onClick={() => onChangeEnvironment({ ...environment, turbidity:null, rayleigh:null, cloud_coverage:null, cloud_density:null })}>Kế thừa khí quyển đã lưu</button>
        </section>
        {environment.fog_enabled && <section className={styles['section-box']}>
          <h3 className={styles['section-label']}>Sương mù theo khoảng cách</h3>
          <label className={styles['field']}>Màu sương mù<input aria-label="Màu sương mù" type="color" value={environment.fog_color} onChange={event => onChangeEnvironment({ ...environment, fog_color:event.target.value })} /></label>
          <StudioNumberField label="Sương mù bắt đầu (m)" min={0} value={environment.fog_near} onChange={fog_near => onChangeEnvironment({ ...environment, fog_near })} />
          <StudioNumberField label="Sương mù kết thúc (m)" min={.01} value={environment.fog_far} onChange={fog_far => onChangeEnvironment({ ...environment, fog_far })} />
        </section>}
      </aside>
    );
  }

  const geometry = studioBoundsGeometry(exploreArea);
  return (
    <aside className={styles['inspector']}>
      <div className={styles['inspector-head']}>
        <h2 className={styles['inspector-title']}>Explore Area</h2>
        <span className={styles['live-pill']}>{exploreArea.enabled ? 'Đang bật' : 'Đã tắt'}</span>
      </div>

      <div className={styles['section-box']}>
        <div className={styles['section-label']}>Chế độ tự do khám phá</div>
        <div className={styles['field']}>
          <label>Trạng thái</label>
          <select
            className={styles['select']}
            value={exploreArea.enabled ? 'on' : 'off'}
            aria-label="Trạng thái vùng khám phá"
            onChange={event =>
              onChangeExploreArea({ ...exploreArea, enabled: event.target.value === 'on' })
            }
          >
            <option value="on">Cho phép người xem tự di chuyển</option>
            <option value="off">Khóa theo góc quay kịch bản</option>
          </select>
        </div>
        <div className={styles['field']}>
          <label>Chế độ điều hướng</label>
          <select
            className={styles['select']}
            value={exploreArea.mode}
            aria-label="Chế độ điều hướng khám phá"
            onChange={event =>
              onChangeExploreArea({
                ...exploreArea,
                mode: event.target.value as StudioExploreAreaConfig['mode'],
              })
            }
          >
            <option value="orbit">Orbit quanh công trình</option>
            <option value="walk">Đi bộ góc nhìn thứ nhất (Walk)</option>
            <option value="guided_bounds">Giới hạn vùng tham quan</option>
          </select>
        </div>
      </div>

      <div className={styles['section-box']}>
        <div className={styles['section-label']}>Vùng giới hạn (Bounding Box · m)</div>
        <div className={styles['asset-card-actions']}>
          <button type="button" className={styles['btn']} disabled={!onFitExplore} onClick={onFitExplore}>Căn vùng theo model</button>
          <button type="button" className={styles['btn']} disabled={!onCaptureExplore} onClick={onCaptureExplore}>Lấy điểm bắt đầu hiện tại</button>
        </div>
        {(['center', 'size'] as const).map(field => <div key={field}><p className={styles['section-label']}>{field === 'center' ? 'Tâm vùng (m)' : 'Kích thước W / H / D (m)'}</p>
          <div className={styles['vec3-grid']}>{(['x','y','z'] as const).map(axis => <StudioNumberField key={axis} label={`${field === 'center' ? 'Tâm' : 'Kích thước'} ${axis.toUpperCase()}`}
            min={field === 'size' ? .01 : -1_000_000} value={geometry[field][axis]} onChange={value => {
              const next = { ...geometry[field], [axis]:value };
              try { onChangeExploreArea(setStudioBounds(exploreArea, field === 'center' ? next : geometry.center, field === 'size' ? next : geometry.size)); } catch { /* Numeric limits preserve the existing valid area. */ }
            }} />)}</div></div>)}
        <StudioNumberField label="Xoay vùng quanh Y (độ)" min={-360} max={360} value={exploreArea.rotation_y_deg ?? 0} onChange={rotation_y_deg => onChangeExploreArea({ ...exploreArea, rotation_y_deg })} />
        <Vec3Editor label="Explore spawn position" value={exploreArea.spawn_pos} onChange={spawn_pos=>onChangeExploreArea({...exploreArea,spawn_pos})} />
        <Vec3Editor label="Explore spawn target" value={exploreArea.spawn_target} onChange={spawn_target=>onChangeExploreArea({...exploreArea,spawn_target})} />
        <label><input type="checkbox" checked={exploreArea.collision_enabled} onChange={event=>onChangeExploreArea({...exploreArea,collision_enabled:event.target.checked})} /> Walk collision</label>
        <Vec3Editor
          label="Min Bounds (X / Y / Z)"
          value={exploreArea.min_bounds}
          onChange={min_bounds => onChangeExploreArea({ ...exploreArea, min_bounds })}
        />
        <Vec3Editor
          label="Max Bounds (X / Y / Z)"
          value={exploreArea.max_bounds}
          onChange={max_bounds => onChangeExploreArea({ ...exploreArea, max_bounds })}
        />
      </div>

      <div className={styles['section-box']}>
        <div className={styles['section-label']}>Khoảng cách &amp; Va chạm</div>
        <div className={styles['vec3-grid']}>
          <div className={styles['field']}>
            <label>Min dist (m)</label>
            <input
              type="number"
              className={styles['input']}
              value={exploreArea.min_distance}
              onChange={event =>
                onChangeExploreArea({ ...exploreArea, min_distance: Number(event.target.value) })
              }
            />
          </div>
          <div className={styles['field']}>
            <label>Max dist (m)</label>
            <input
              type="number"
              className={styles['input']}
              value={exploreArea.max_distance}
              onChange={event =>
                onChangeExploreArea({ ...exploreArea, max_distance: Number(event.target.value) || 30 })
              }
            />
          </div>
          <div className={styles['field']}>
            <label>Polar max (°)</label>
            <input
              type="number"
              className={styles['input']}
              value={exploreArea.max_polar_deg}
              onChange={event =>
                onChangeExploreArea({ ...exploreArea, max_polar_deg: Number(event.target.value) })
              }
            />
          </div>
        </div>
      </div>
      <section className={styles['section-box']}>
        <h3 className={styles['section-label']}>Giới thiệu khi khám phá</h3>
        <label className={styles['field']}>Tiêu đề<input aria-label="Tiêu đề khám phá" className={styles['input']} maxLength={250} value={exploreArea.title ?? ''} onChange={event => onChangeExploreArea({ ...exploreArea, title:event.target.value })} /></label>
        <label className={styles['field']}>Mô tả<textarea aria-label="Mô tả khám phá" className={styles['textarea']} rows={4} maxLength={20000} value={exploreArea.description ?? ''} onChange={event => onChangeExploreArea({ ...exploreArea, description:event.target.value })} /></label>
      </section>
    </aside>
  );
}
