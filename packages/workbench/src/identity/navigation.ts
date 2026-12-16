import {projectRef,legacyProject,projectLink} from '../gis/projectLink';
import { useEffect, useState } from 'react';

export const STORE_SECTIONS = new Set(['/apps', '/portal', '/website', '/marketplace']);
const NAVIGATION_EVENT = 'ovf:navigation';
export const FRAMEWORK_PAGES = { assistant: '/ai', cloud: '/cloud', work: '/work' } as const;
export type FrameworkPage = keyof typeof FRAMEWORK_PAGES;
export function frameworkPage(path: string): FrameworkPage | undefined {
  return (Object.keys(FRAMEWORK_PAGES) as FrameworkPage[]).find(key => FRAMEWORK_PAGES[key] === path);
}
const RETURN_PATHS = new Set([...Object.values(FRAMEWORK_PAGES), '/invite', '/apps', '/app', '/studio', '/account', '/portal', '/setup', '/website', '/marketplace', '/admin']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORM_SLUG = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const METADATA_IDENTIFIER = /^[a-zA-Z][a-zA-Z0-9_]{0,99}$/;

export interface ApplicationLocation {
  pathname: string;
  search: string;
  homeView?: string;
  workspaceAccount?: 'profile' | 'organizations';
}

function currentLocation(): ApplicationLocation {
  const { pathname, search } = window.location;
  const view = history.state?.homeView;
  const account = history.state?.workspaceAccount;
  return {
    pathname, search,
    homeView: pathname === '/' && STORE_SECTIONS.has(view) ? view : undefined,
    workspaceAccount: history.state?.storeDialog && (account === 'profile' || account === 'organizations') ? account : undefined,
  };
}

/** Back dismisses the dialog without replacing the app, document or Studio URL. */
export function openWorkspaceAccount(view: 'profile' | 'organizations') {
  if (history.state?.workspaceAccount) return;
  history.pushState({storeDialog: true, workspaceAccount: view}, '');
  window.dispatchEvent(new Event(NAVIGATION_EVENT));
}

/** Restore only approved routes within this application after authentication. */
export function safeReturnTo(value?: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return '/';
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin) return '/';
    const form = /^\/forms\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (form && UUID.test(form[1]) && FORM_SLUG.test(form[2]) && value.split(/[?#]/, 1)[0] === url.pathname) {
      return url.pathname;
    }
    const legacy=legacyProject(url.pathname);
    if(legacy&&value.split(/[?#]/,1)[0]===url.pathname)return legacy;
    if (!RETURN_PATHS.has(url.pathname)) return '/';
    // No arbitrary continuation, token, or authorization parameters survive a redirect.
    if (url.pathname !== '/app' && url.pathname !== '/studio') return url.pathname;
    const [app, extraApp] = url.searchParams.getAll('app');
    if (app === undefined || extraApp !== undefined || !METADATA_IDENTIFIER.test(app)) {
      if (url.pathname === '/studio') return '/studio';
      const views = url.searchParams.getAll('view');
      if (app !== undefined || views.length !== 1 || views[0] !== 'workspace') return '/';
      const [panel, extraPanel] = url.searchParams.getAll('panel');
      return extraPanel === undefined && (panel === 'assistant' || panel === 'cloud' || panel === 'work')
        ? FRAMEWORK_PAGES[panel] : '/app?view=workspace';
    }
    const query = new URLSearchParams({ app });
    const modules=url.searchParams.getAll('module');
    if(app==='openviet_erp' && modules.length===1 && /^[a-z][a-z0-9_-]{0,63}$/.test(modules[0])) query.set('module',modules[0]);
    if (url.pathname === '/app') {
      if(app==='openviet_gis'||(app==='openviet_erp'&&query.get('module')==='gis-expenses')){
        const ref=projectRef(url.searchParams);
        if(ref===null)return '/';
        if(ref)return projectLink(ref,app==='openviet_erp');
      }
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
    return '/';
  }
}

export function loginDestination(next: string | null, canAccessWorkbench = true): string {
  const target = safeReturnTo(next);
  return target === '/' && !canAccessWorkbench ? '/portal' : target;
}

// Only an explicit app, document or Framework page link should continue into a workspace after onboarding.
export function pendingDestination(next: string | null | undefined, organizations: boolean): string {
  const target = safeReturnTo(next);
  if (target === '/invite' || target === '/account') return target;
  if (!organizations) return '/setup';
  if (target === '/') return '/';
  return target.startsWith('/app?') || frameworkPage(target) ? '/setup?next=' + encodeURIComponent(target) : '/setup';
}

export function afterOrganization(canAccessWorkbench: boolean): string {
  if (!canAccessWorkbench) return '/portal';
  const target = safeReturnTo(new URLSearchParams(location.search).get('next'));
  return target.startsWith('/app?') || frameworkPage(target) ? target : '/';
}

export function navigate(path: string, options: { replace?: boolean; storeDialog?: boolean; homeView?: string } = {}): void {
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\u0000-\u001f]/.test(path)) return;
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin) return;
  const target = url.pathname + url.search + url.hash;
  const view = target === '/' && options.homeView && STORE_SECTIONS.has(options.homeView) ? options.homeView : undefined;
  const state = view ? {homeView: view} : options.storeDialog ? {
    storeDialog: true, fromHome: location.pathname === '/' || !!history.state?.fromHome,
    previousSection: STORE_SECTIONS.has(location.pathname) ? location.pathname : history.state?.homeView ?? history.state?.previousSection,
  } : {};
  if (options.replace) window.history.replaceState(state, '', target);
  else if (view !== history.state?.homeView || target !== window.location.pathname + window.location.search + window.location.hash) window.history.pushState(state, '', target);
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

/** Sections have normal Back history. Replace only when switching between dialogs. */
export function openStoreTool(path: string) {
  // Keep the Store URL stable for signed-in navigation. Direct links still go through the route guards.
  if (STORE_SECTIONS.has(path) && document.querySelector('.ovf-workbench .ovf-home-nav')) {
    navigate('/', {homeView: path});
    return;
  }
  const replace = !!document.querySelector('dialog.ovf-store-dialog[open]');
  navigate(path, {replace, storeDialog:!replace || !!history.state?.storeDialog});
}

export function followStoreLink(event: React.MouseEvent<HTMLAnchorElement>) {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
      event.currentTarget.target || event.currentTarget.origin !== location.origin) return;
  event.preventDefault();
  const {pathname, search} = event.currentTarget;
  if (pathname === '/') navigate('/', {replace:true});
  else openStoreTool(pathname + search);
}
