import React, { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { IconDownload, IconFile } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { normalizeSearchText } from '../registries';
import { queryLimit, trustedEndpoint } from '../aiClient';
import type { AttachmentContext } from './ScalarFieldControl';
import type { ChildRowValues } from './ChildTableEditor';

const formats = {
  xlsx: ['Excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  pdf: ['PDF', 'application/pdf'],
  docx: ['Word', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  pptx: ['PowerPoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  csv: ['CSV', 'text/csv'],
  zip: ['ZIP', 'application/zip'],
};
export type Format = keyof typeof formats;
const keys = Object.keys(formats) as Format[];
export function fileCommand(text: string) {
  const match = normalizeSearchText(text).match(/^(?:tao|xuat)\s+(?:(?:file|tep)\s+)?([a-z]+)[.!]?$/);
  return match && keys.find(k => k === match[1] || formats[k][0].toLowerCase() === match[1]);
}
interface Props {
  format: Format; choose: (format?: Format) => void; origin: AttachmentContext;
  name: string; label: string; table: string; first: number; cells: string[]; rows: ChildRowValues[];
}
export function ArtifactViewer({ format, choose, origin, name, label, table, first, cells, rows }: Props) {
  const { authToken } = useWorkbench();
  const [busy, wait] = useState(false);
  const [error, warn] = useState('');
  const [file, setFile] = useState<{ url: string; size: number }>();
  const request = useRef<AbortController | null>(null);
  const url = useRef('');
  const view = useRef<HTMLDivElement>(null);
  const limit = queryLimit(cells, '');
  useLayoutEffect(() => {
    setFile(undefined); wait(false); warn('');
    view.current?.scrollIntoView({ block: 'nearest' });
    return () => {
      request.current?.abort(); request.current = null;
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = '';
    };
  }, [rows, format, authToken, name, first, cells.length, table, origin.documentId, origin.app, origin.doctype]);
  async function generate() {
    if (request.current || limit || !authToken || file) return;
    const controller = new AbortController();
    request.current = controller;
    wait(true); warn('');
    try {
      if (!trustedEndpoint()) throw new Error();
      const res = await fetch('/api/ai/artifacts', {
        method: 'POST', signal: controller.signal, redirect: 'error', cache: 'no-store',
        headers: { Authorization: 'Bearer ' + authToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format, app: origin.app, doctype: origin.doctype, document_id: origin.documentId,
          table, column: name, first_row: first, cells,
          column_label: new TextEncoder().encode(label).length <= 128 ? label : undefined,
        }),
      });
      if (!res.ok || res.headers.get('content-type')?.split(';')[0].trim() !== formats[format][1]) throw new Error();
      const blob = await res.blob();
      if (controller.signal.aborted || !blob.size) throw new Error();
      url.current = URL.createObjectURL(blob);
      setFile({ url: url.current, size: blob.size });
    } catch {
      if (!controller.signal.aborted) warn('Không tạo được tệp. Kiểm tra quyền và dịch vụ tạo tệp trên máy chủ OpenViet.');
    } finally {
      if (request.current === controller) { request.current = null; wait(false); }
    }
  }
  const filename = 'openviet.' + format;
  return <div className="ovf-ai-review ovf-ai-artifact" ref={view} role="region" aria-label="Tạo tệp từ vùng chọn">
    <div className="ovf-ai-formats">
      {keys.map(k => <button type="button" key={k} disabled={busy} aria-pressed={k === format}
        onClick={() => choose(k)}>{formats[k][0]}</button>)}
    </div>
    <strong>{label} · {cells.length} ô</strong>
    {limit ? <small role="alert">{limit}</small> :
      <ol aria-label="Nội dung vùng chọn" start={first}>{cells.map((cell,i) => <li key={i}>{cell || '(ô trống)'}</li>)}</ol>}
    <small>Chỉ gửi vùng này và thông tin phiếu đến OpenViet. Không gửi OpenAI hoặc lưu vào Cloud.</small>
    {error && <small role="alert">{error}</small>}
    {busy && <span role="status">Đang tạo {formats[format][0]}…</span>}
    {file && <>
      <span className="ovf-ai-file"><IconFile /> <strong>{filename}</strong> · {file.size.toLocaleString('vi-VN')} byte</span>
      {format === 'pdf' && navigator.pdfViewerEnabled &&
        <iframe title="Xem trước PDF" src={file.url} referrerPolicy="no-referrer" />}
    </>}
    <div>
      <Button size="small" onClick={() => choose()}>{file ? 'Đóng tệp' : 'Hủy'}</Button>
      {file ? <a href={file.url} download={filename}><IconDownload /> Tải xuống</a> :
        <Button type="primary" size="small" disabled={busy || !!limit} onClick={generate}>Tạo {formats[format][0]}</Button>}
    </div>
  </div>;
}
