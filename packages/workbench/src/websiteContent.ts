import { useEffect, useState } from "react";
export type ContentKind = "page" | "form" | "portal" | "external_app" | "role_workspace" | "theme" | "menu" | "blog_post";
export interface WorkspaceShortcut { app: string; doctype: string }
export interface PublishedRoleWorkspace {
  key: string;
  payload: { title: string; description: string; shortcuts: (WorkspaceShortcut & { label: string })[] };
}
export interface Block {
  type: "heading" | "paragraph" | "image" | "link" | "form" | "hero" | "section" | "quote" | "divider" | "spacer";
  text?: string; url?: string; alt?: string; label?: string; slug?: string;
  heading?: string; image_url?: string; action_label?: string; action_url?: string;
  columns?: Block[][]; tone?: "plain" | "muted" | "accent"; spacing?: "compact" | "normal" | "wide";
  attribution?: string; size?: "small" | "medium" | "large";
}
export interface MenuItem { label: string; url: string; children?: MenuItem[] }
export interface Payload {
  title: string; description?: string; blocks?: Block[]; app?: string; doctype?: string; fields?: string[];
  allow_anonymous?: boolean; fixed_values?: Record<string, unknown>; success_message?: string; url?: string; roles?: string[];
  shortcuts?: WorkspaceShortcut[];
  brand_name?: string; primary_color?: string; background_color?: string; text_color?: string;
  font?: string; max_width?: string; logo_url?: string; footer_text?: string; home_slug?: string;
  items?: MenuItem[]; author?: string; published_at?: string; tags?: string[]; cover_url?: string;
}
export interface SiteContent { kind: string; key: string; version: number; payload: Payload; published_payload: Payload | null; published_version: number | null }
export interface PublicContent { kind: string; key: string; version: number; payload: Payload }

class WebsiteRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function request<T>(path: string, token = "", init: RequestInit = {}, send:typeof fetch = fetch): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", "Bearer " + token);
  if (init.body) headers.set("Content-Type", "application/json");
  const response = await send(path, { ...init, headers, cache: "no-store" });
  const data = await response.json().catch(() => ({})) as { message?: string; errors?: { field?: string; message: string }[] };
  if (!response.ok) throw new WebsiteRequestError(response.status, data.errors?.map(e => (e.field || "") + ": " + e.message).join("\n") || data.message || (response.status === 404 ? "Nội dung chưa được xuất bản hoặc không tồn tại." : "Không thể thực hiện yêu cầu."));
  return data as T;
}
export function useResource<T>(path: string, token = "") {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setData(null); setError(null);
    void request<T>(path, token, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch((err: unknown) => { if (!controller.signal.aborted) setError(err instanceof Error ? err : new Error(String(err))); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, token, revision]);
  return { data, error: error?.message ?? "", errorStatus: error instanceof WebsiteRequestError ? error.status : null, loading, refresh: () => setRevision(value => value + 1) };
}
export function contentUrl(raw?: string): string | undefined {
  if (!raw || /[\\\u0000-\u001f]/.test(raw)) return undefined;
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  try { const url = new URL(raw); return url.protocol === "https:" && !url.username && !url.password ? url.toString() : undefined; } catch { return undefined; }
}
