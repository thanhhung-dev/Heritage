import { adminNavigation,hasPermissions } from '@/features/admin/navigation';
export function adminLandingPath(user:unknown):string {
  if(!user || typeof user!=='object' || !('permissions' in user) || !Array.isArray(user.permissions))return '/admin';
  const grants=user.permissions.filter((value):value is string=>typeof value==='string');
  return adminNavigation.find(item=>hasPermissions(grants,item.permissions))?.href??'/admin';
}
