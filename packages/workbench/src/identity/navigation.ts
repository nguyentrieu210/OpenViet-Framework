import { useEffect, useState } from 'react';

const NAVIGATION_EVENT = 'ovf:navigation';
const RETURN_PATHS = new Set(['/invite', '/apps', '/app', '/studio', '/account', '/portal', '/setup', '/website', '/marketplace', '/admin']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORM_SLUG = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const METADATA_IDENTIFIER = /^[a-zA-Z][a-zA-Z0-9_]{0,99}$/;

export interface ApplicationLocation {
  pathname: string;
  search: string;
}

function currentLocation(): ApplicationLocation {
  return { pathname: window.location.pathname, search: window.location.search };
}

/** Restore only approved routes within this application after authentication. */
export function safeReturnTo(value?: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return '/apps';
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin) return '/apps';
    const form = /^\/forms\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (form && UUID.test(form[1]) && FORM_SLUG.test(form[2]) && value.split(/[?#]/, 1)[0] === url.pathname) {
      return url.pathname;
    }
    if (!RETURN_PATHS.has(url.pathname)) return '/apps';
    // No arbitrary continuation, token, or authorization parameters survive a redirect.
    if (url.pathname !== '/app' && url.pathname !== '/studio') return url.pathname;
    const [app, extraApp] = url.searchParams.getAll('app');
    if (app === undefined || extraApp !== undefined || !METADATA_IDENTIFIER.test(app)) return url.pathname;
    const query = new URLSearchParams({ app });
    if (url.pathname === '/app') {
      const [doctype, extraDocType] = url.searchParams.getAll('doctype');
      const [record, extraRecord] = url.searchParams.getAll('record');
      if (doctype !== undefined && extraDocType === undefined && METADATA_IDENTIFIER.test(doctype)
        && extraRecord === undefined && (record === undefined || UUID.test(record))) {
        query.set('doctype', doctype);
        if (record !== undefined) query.set('record', record);
      }
    }
    return url.pathname + '?' + query.toString();
  } catch {
    return '/apps';
  }
}

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\u0000-\u001f]/.test(path)) return;
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin) return;
  const target = url.pathname + url.search + url.hash;
  if (options.replace) window.history.replaceState({}, '', target);
  else if (target !== window.location.pathname + window.location.search + window.location.hash) window.history.pushState({}, '', target);
  window.dispatchEvent(new Event(NAVIGATION_EVENT));
}

export function useLocation(): ApplicationLocation {
  const [location, setLocation] = useState(currentLocation);
  useEffect(() => {
    const update = () => setLocation(currentLocation());
    window.addEventListener('popstate', update);
    window.addEventListener(NAVIGATION_EVENT, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(NAVIGATION_EVENT, update);
    };
  }, []);
  return location;
}

/** Defense in depth: accept only configured HTTPS or loopback development endpoints. */
export function safeIdentityUrl(value?: string | null): string | null {
  if (!value || /[\\\u0000-\u001f]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash) return null;
    if (url.protocol === 'https:') return url.toString();
    const local = new Set(['localhost', '127.0.0.1', '[::1]']);
    if (url.protocol === 'http:' && local.has(url.hostname) && local.has(window.location.hostname)) return url.toString();
    return null;
  } catch {
    return null;
  }
}
