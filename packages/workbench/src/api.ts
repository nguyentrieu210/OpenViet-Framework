const API_BASE_KEY = 'ovf:api_base_url';

// A co-hosted ERP uses the Framework origin and session but a separate business API.
export const hostedErp = typeof document !== 'undefined' &&
  !!document.querySelector('meta[name="openviet-erp"][content="hosted"]');
// Keep retained panels on their own backend regardless of browser navigation.
export const erpFetch: typeof fetch = (input, init) =>
  fetch(hostedErp && typeof input === 'string' && input.startsWith('/api/') ? '/erp'+input : input, init);

let overrideBaseUrl: string | null = null;
let interceptorInstalled = false;
let documentScope: {token:string;code:string} | undefined;

export function bindDocumentCompany(token:string,code:string) {
  const binding={token,code};
  documentScope=binding;
  return ()=>{ if(documentScope===binding) documentScope=undefined; };
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    return '';
  }
  return trimmed;
}

export function getApiBaseUrl(): string {
  if (hostedErp) return '';
  if (overrideBaseUrl !== null) return overrideBaseUrl;
  try {
    const stored = window.localStorage.getItem(API_BASE_KEY);
    if (stored) {
      const normalized = normalizeBaseUrl(stored);
      if (normalized) return normalized;
    }
  } catch {
    // Ignore storage access errors
  }
  const win = window as unknown as { __OVF_API_URL__?: string };
  if (typeof win.__OVF_API_URL__ === 'string') {
    const normalized = normalizeBaseUrl(win.__OVF_API_URL__);
    if (normalized) return normalized;
  }
  return '';
}

export function setApiBaseUrl(raw: string): string {
  const normalized = normalizeBaseUrl(raw);
  overrideBaseUrl = normalized;
  try {
    if (normalized) {
      window.localStorage.setItem(API_BASE_KEY, normalized);
    } else {
      window.localStorage.removeItem(API_BASE_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
  return normalized;
}

export function apiUrl(path: string): string {
  if (!path.startsWith('/api/')) return path;
  const base = getApiBaseUrl();
  return base ? `${base}${path}` : path;
}

/**
 * Installs a lightweight fetch wrapper so relative `/api/...` calls automatically target the
 * configured backend URL in Tauri Desktop or standalone frontend deployments.
 */
export function installApiBaseUrlInterceptor(initialBaseUrl?: string): void {
  if (initialBaseUrl) {
    overrideBaseUrl = normalizeBaseUrl(initialBaseUrl);
  }
  if (interceptorInstalled || typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return;
  }
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const isApi = typeof input === 'string' && input.startsWith('/api/');
    const isErp = hostedErp && typeof input === 'string' && input.startsWith('/erp/api/');
    if (documentScope && typeof input === 'string' &&
        (hostedErp ? isErp : isApi || (getApiBaseUrl() && input.startsWith(apiUrl('/api/'))))) {
      const headers = new Headers(init?.headers);
      if (headers.get('Authorization') === 'Bearer '+documentScope.token) {
        headers.set('X-OVF-Company', documentScope.code);
        init={...init, headers};
      }
    }
    const target = isApi ? apiUrl(input as string) : input;
    return originalFetch(target, init).then((response) => {
      if ((isApi || isErp) && response.status === 401) {
        const authorization = new Headers(init?.headers).get('Authorization');
        if (authorization?.startsWith('Bearer ')) {
          window.dispatchEvent(new CustomEvent('ovf:unauthorized', {
            detail: { token: authorization.slice(7) },
          }));
        }
      }
      return response;
    });
  };
  interceptorInstalled = true;
}

/**
 * When running inside the Tauri 2 desktop shell, queries `ovf_desktop_info` for the configured
 * default backend URL if the user has not saved a custom API URL yet.
 */
export async function detectTauriDefaultApiUrl(): Promise<string | null> {
  if (getApiBaseUrl()) return null;
  const win = window as unknown as {
    __TAURI_INTERNALS__?: {
      invoke?: (cmd: string) => Promise<{ default_api_url?: string }>;
    };
  };
  const invoke = win.__TAURI_INTERNALS__?.invoke;
  if (typeof invoke !== 'function') return null;
  try {
    const info = await invoke('ovf_desktop_info');
    if (info?.default_api_url) {
      return setApiBaseUrl(info.default_api_url);
    }
  } catch {
    // Not running inside Tauri or command unavailable
  }
  return null;
}
