import type { StudioSceneBundle } from '../content-adapter';
import { studioCameraIssues } from './studio-editor';

export function studioDraftIssues(bundle: StudioSceneBundle, pathUrl?: string | null): string[] {
  const issues = studioCameraIssues(bundle.camera, pathUrl), environment = bundle.environment, explore = bundle.exploreArea;
  if (bundle.narrative && (!bundle.narrative.title.trim() || bundle.narrative.title.length > 250 || bundle.narrative.description.length > 20000)) {
    issues.push('Nhập tên phân cảnh tối đa 250 ký tự và câu chuyện tối đa 20.000 ký tự.');
  }
  if (environment.sky_preset === 'custom_hdri' && !environment.hdri_url.trim()) issues.push('Chọn hoặc tải file HDRI trước khi lưu.');
  if (![environment.exposure, environment.ambient_intensity, environment.fog_near, environment.fog_far].every(Number.isFinite)
      || environment.exposure < 0 || environment.ambient_intensity < 0 || environment.fog_near < 0 || environment.fog_far <= environment.fog_near) {
    issues.push('Kiểm tra ánh sáng và khoảng gần/xa của sương mù.');
  }
  if (explore.enabled && ((['x', 'y', 'z'] as const).some(axis => !Number.isFinite(explore.min_bounds[axis])
      || !Number.isFinite(explore.max_bounds[axis]) || explore.min_bounds[axis] >= explore.max_bounds[axis])
      || !Number.isFinite(explore.min_distance) || !Number.isFinite(explore.max_distance)
      || explore.min_distance < 0 || explore.max_distance <= 0 || explore.min_distance > explore.max_distance)) {
    issues.push('Vùng khám phá và khoảng cách camera phải có giới hạn hợp lệ.');
  }
  return issues;
}
