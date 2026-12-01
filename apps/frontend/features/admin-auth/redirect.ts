/** Only local app paths are accepted; URL parsing catches encoded/backslash redirects. */
export function adminReturnPath(value: string | null): string {
  if (!value || !value.startsWith('/') || /[\\\u0000-\u0020]/.test(value)) return '/admin';
  try {
    const url = new URL(value, 'https://heritage.invalid');
    if (url.origin !== 'https://heritage.invalid' || (url.pathname !== '/admin' && !url.pathname.startsWith('/admin/'))
      || url.pathname.startsWith('/admin/login')) return '/admin';
    return url.pathname + url.search + url.hash;
  } catch { return '/admin'; }
}
