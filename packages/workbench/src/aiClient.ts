import { getApiBaseUrl } from './api';

export type Source = 'organization' | 'personal';
export interface Connection {
  provider: 'openai';
  model: string;
  personal: boolean;
  organization: boolean;
  can_connect: boolean;
  vision: boolean;
}
export type Picture = { mime: 'image/png' | 'image/jpeg'; data: string };
export type ImageQuery = { source: Source; mode: 'ask'; prompt: string; images: Picture[] };
export type TableQuery = {
  source: Source; mode: 'ask' | 'plan' | 'edit'; prompt: string;
  app: string; doctype: string; document_id?: string; table: string; column: string;
  first_row: number; cells: string[]; images?: Picture[];
};
export const tools = {
  'images.validate': 'Kiểm tra tệp ảnh',
  'selection.authorize': 'Kiểm tra quyền trên vùng chọn',
  'openai.responses': 'Nhận phản hồi OpenAI',
  'proposal.validate': 'Kiểm tra đề xuất',
};
export type TableAnswer = {
  answer: string;
  proposal: { row: number; value: string }[];
  events: { tool: keyof typeof tools; status: 'completed' }[];
};

export function trustedEndpoint() {
  try {
    const url = new URL(getApiBaseUrl() || location.origin);
    if (url.username || url.password || url.search || url.hash) return;
    if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return url.origin;
  } catch { return; }
}

export async function aiRequest(token: string, path: 'connection' | 'check' | 'table', method: string,
  signal: AbortSignal, data?: unknown) {
  if (!token || !trustedEndpoint()) throw new Error();
  const res = await fetch('/api/ai/' + path, {
    method, signal, cache: 'no-store', redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  // Never reflect a raw provider, proxy or credential error in the UI.
  if (!res.ok) {
    const problem = await res.json().catch(() => null);
    const code = problem?.code;
    if (code === 'image_limit' || code === 'invalid_image' || code === 'vision_unavailable') throw new Error(code);
    throw new Error();
  }
  return res.json() as Promise<unknown>;
}

export function connectionStatus(raw: unknown): Connection {
  const data = raw as Connection;
  if (data?.provider !== 'openai' || typeof data.model !== 'string' || !/^[a-zA-Z0-9._:-]{1,100}$/.test(data.model) ||
      [data.personal, data.organization, data.can_connect].some(value => typeof value !== 'boolean')) throw new Error();
  return { provider: data.provider, model: data.model, personal: data.personal,
    organization: data.organization, can_connect: data.can_connect, vision: data.vision === true };
}

export function queryLimit(cells: string[], prompt: string) {
  const encoder = new TextEncoder();
  const sizes = cells.map(value => encoder.encode(value).length);
  if (!cells.length || cells.length > 100) return 'Chọn từ 1 đến 100 ô để gửi OpenAI.';
  if (sizes.some(size => size > 1024)) return 'Có ô vượt quá 1.024 byte. Hãy chọn vùng nhỏ hơn.';
  if (sizes.reduce((sum, size) => sum + size, 0) > 16000) return 'Vùng chọn vượt quá 16.000 byte.';
  if (encoder.encode(prompt).length > 2000) return 'Rút gọn lệnh xuống dưới 2.000 byte.';
}

export function tableAnswer(raw: unknown, query: TableQuery | ImageQuery): TableAnswer {
  const cells = "cells" in query ? query.cells : [];
  const first = "first_row" in query ? query.first_row : 1;
  const data = raw as TableAnswer;
  if (typeof data?.answer !== 'string' || !Array.isArray(data.events) || !Array.isArray(data.proposal) ||
      (query.mode === 'ask' && data.proposal.length > 0) || data.proposal.length > cells.length) throw new Error();
  const seen = new Set<number>();
  for (const edit of data.proposal) {
    if (!Number.isInteger(edit.row) || edit.row < first || edit.row >= first + cells.length ||
        seen.has(edit.row) || typeof edit.value !== 'string' || new TextEncoder().encode(edit.value).length > 1024) throw new Error();
    seen.add(edit.row);
  }
  return {
    answer: data.answer, proposal: data.proposal.map(({ row, value }) => ({ row, value })),
    events: data.events.filter(e => typeof e?.tool === 'string' && Object.hasOwn(tools, e.tool) && e.status === 'completed')
      .map(({ tool, status }) => ({ tool, status })),
  };
}
