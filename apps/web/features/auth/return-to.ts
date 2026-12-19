const base = 'https://local.invalid';
/** One check for server OTP, guest handoff, browser login and account links. */
export function normalizeReturnTo(value: string | null | undefined, fallback = '/workspace') {
  if (!value?.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value))
    return fallback;
  try {
    const url = new URL(value, base);
    if (url.origin !== base) return fallback;
    let path = url.pathname;
    for (let i = 0; i < 4; i++) {
      if (
        /^\/(?:login|auth|api)(?:\/|$)/i.test(path) ||
        path.startsWith('//') ||
        /[\\\u0000-\u001f\u007f]/.test(path)
      )
        return fallback;
      if (!/%[a-f0-9]{2}/i.test(path)) return url.pathname + url.search + url.hash;
      path = decodeURIComponent(path);
      if (path.split('/').some((segment) => segment === '..' || segment === '.')) return fallback;
    }
  } catch {
    /* malformed path */
  }
  return fallback;
}
export const safeReturnTo = normalizeReturnTo;
export const loginHref = (path: string) =>
  '/login?' + new URLSearchParams({ returnTo: normalizeReturnTo(path) });
