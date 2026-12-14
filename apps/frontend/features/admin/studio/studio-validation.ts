import type { StudioSceneBundle } from '../content-adapter';
import { studioCameraIssues } from './studio-editor';

export function studioDraftIssues(bundle: StudioSceneBundle, pathUrl?: string | null): string[] {
  const issues = studioCameraIssues(bundle.camera, pathUrl), environment = bundle.environment, explore = bundle.exploreArea;
  if (bundle.narrative && (!bundle.narrative.title.trim() || bundle.narrative.title.length > 250 || bundle.narrative.description.length > 20000)) {
    issues.push('Enter a scene title (max 250 chars) and story text (max 20,000 chars).');
  }
  if (environment.sky_preset === 'custom_hdri' && !environment.hdri_url.trim()) issues.push('Select or upload an HDRI file before saving.');
  if (![environment.exposure, environment.ambient_intensity, environment.fog_near, environment.fog_far].every(Number.isFinite)
      || environment.exposure < 0 || environment.ambient_intensity < 0 || environment.fog_near < 0 || environment.fog_far <= environment.fog_near) {
    issues.push('Check exposure and fog near/far distances.');
  }
  const atmosphere = [[environment.turbidity,20], [environment.rayleigh,4], [environment.cloud_coverage,1], [environment.cloud_density,1]] as const;
  if (atmosphere.some(([value,max]) => value != null && (!Number.isFinite(value) || value < 0 || value > max))
    || !Number.isFinite(environment.sun_elevation) || Math.abs(environment.sun_elevation) > 90
    || !Number.isFinite(environment.sun_azimuth) || Math.abs(environment.sun_azimuth) > 360
    || environment.exposure > 100 || environment.ambient_intensity > 100 || environment.fog_far > 1_000_000
    || !/^#[a-f\d]{6}$/i.test(environment.fog_color)) issues.push('Check atmosphere, cloud, and sun limits.');
  if ((['x', 'y', 'z'] as const).some(axis => !Number.isFinite(explore.min_bounds[axis])
      || !Number.isFinite(explore.max_bounds[axis]) || explore.min_bounds[axis] >= explore.max_bounds[axis])
      || !Number.isFinite(explore.min_distance) || !Number.isFinite(explore.max_distance)
      || explore.min_distance < 0 || explore.max_distance <= 0 || explore.min_distance > explore.max_distance) {
    issues.push('Explore area bounds and camera distances must be valid.');
  }
  if ((explore.rotation_y_deg != null && (!Number.isFinite(explore.rotation_y_deg) || Math.abs(explore.rotation_y_deg) > 360))
    || (explore.title?.length ?? 0) > 250 || (explore.description?.length ?? 0) > 20000
    || !Number.isFinite(explore.max_polar_deg) || explore.max_polar_deg < 0 || explore.max_polar_deg > 180) issues.push('Check explore rotation and polar angle limits.');
  return issues;
}
