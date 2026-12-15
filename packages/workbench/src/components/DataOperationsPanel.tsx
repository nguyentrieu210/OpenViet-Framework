import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Tag } from '@arco-design/web-react';
import { useDocumentFetch, useWorkbench } from '../WorkbenchContext';
import { responseJson, displayValue } from '../dataQuery';
import { normalizeSearchText } from '../registries';
import { claimDataOperation, operationOwner, pendingDataOperation, type DataOperationRequest, type DataOperationKind } from '../dataOperations';
import { beginFileDownload, saveResponseToFile, type WritableFileTarget } from '../downloads';
import { fetchWithRateLimitRetry } from '../transferRequest';
import { WorkbookUtcOffset } from './WorkbookUtcOffset';
import type { ReportQuery } from '../reports';
import '../dataOperations.css';

type Status = 'uploading' | 'ready' | 'queued' | 'running' | 'paused' | 'cancelled' | 'completed' | 'completed_with_errors' | 'failed';
interface Progress {
  phase: string; uploaded_bytes: number; uploaded_chunks: number; input_offset: number;
  normalized_bytes: number; normalized_upload: boolean; total_rows: number | null;
  processed_rows: number; succeeded_rows: number; failed_rows: number;
  result_rows: number; result_bytes: number; error_bytes: number; headers: string[]; columns: string[];
}
interface Operation {
  id: string; kind: DataOperationKind; status: Status; app: string; doctype: string;
  filename: string | null; file_size: number | null; sheet: string | null; progress: Progress; error: string | null;
  created_at: string; updated_at: string; expires_at: string;
}
interface Preview { columns: string[]; rows: Record<string, unknown>[]; sheets: string[]; warnings: string[] }
interface RowPage { columns: string[]; rows: Record<string, unknown>[]; total: number; offset: number; limit: number }
interface SampleValidation { valid_rows: number; failed_rows: number; rows: { row: number; errors: { field?: string; message: string }[] }[] }
interface Limits { worker_enabled: boolean; upload_chunk_bytes: number; limits: { max_upload_bytes: number; xlsx_compressed_bytes: number; max_rows: number; retention_hours: number } }
const labels: Record<Status, string> = {
  uploading: 'Đang tải lên', ready: 'Chờ xác nhận', queued: 'Trong hàng đợi', running: 'Đang xử lý',
  paused: 'Tạm dừng', cancelled: 'Đã hủy', completed: 'Hoàn tất', completed_with_errors: 'Hoàn tất, có dòng lỗi', failed: 'Thất bại',
};
const phases: Record<string, string> = { upload: 'Tải tệp', normalize: 'Đọc bảng tính', snapshot: 'Chốt dữ liệu nguồn', import: 'Nhập bản ghi', process: 'Xử lý bản ghi', order: 'Sắp xếp kết quả', emit: 'Tạo tệp kết quả', complete: 'Hoàn tất' };
const complete = (op: Operation) => op.status === 'completed' || op.status === 'completed_with_errors';
const keyFor = (app: string, name: string) => app + '::' + name;
const bytesText = (bytes: number) => (bytes / 1024 / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' MiB';

export function DataOperationsPanel() {
  const { authToken, principal, metadata, health, documentScope, workspaceActive = true } = useWorkbench();
  const documentFetch = useDocumentFetch();
  const docs = useMemo(() => metadata.getDocTypes().filter(doc => !doc.is_child), [metadata]);
  const ownerKey = operationOwner(principal, documentScope);
  const initial = pendingDataOperation(ownerKey);
  const [request, setRequest] = useState<DataOperationRequest | null>(initial);
  const [kind, setKind] = useState<DataOperationKind>(initial?.kind ?? 'import');
  const [docKey, setDocKey] = useState(initial ? keyFor(initial.app, initial.doctype) : '');
  const [query, setQuery] = useState<ReportQuery | undefined>(initial?.query);
  const [operations, setOperations] = useState<Operation[]>([]);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [utcOffset, setUtcOffset] = useState('');
  const [sampleValidation, setSampleValidation] = useState<SampleValidation | null>(null);
  const [result, setResult] = useState<RowPage | null>(null);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [transferBytes, setTransferBytes] = useState(0);
  const [transferTotal, setTransferTotal] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const handledRequest = useRef<string | null>(null);
  const identityRef = useRef(ownerKey);
  const activeOwnerRef = useRef(ownerKey);
  activeOwnerRef.current = ownerKey;
  const previewLoading = useRef<string | null>(null);
  const canUse = Boolean(authToken && principal && health?.documents_enabled);
  const selected = operations.find(op => op.id === selectedId) ?? null;
  const selectedWorkbook = selected?.filename?.toLowerCase().endsWith('.xlsx') === true;
  const sourceUtcOffset = selectedWorkbook ? utcOffset.trim() || undefined : undefined;
  const attention = operations.filter(op => ['paused', 'failed', 'completed_with_errors'].includes(op.status));
  const shownOperations = attentionOnly ? attention : operations;
  const doc = docs.find(d => keyFor(d.app, d.name) === docKey) ?? docs[0];
  const targetDoc = selected ? docs.find(d => d.app === selected.app && d.name === selected.doctype) : doc;
  const eligible = targetDoc?.fields.filter(f => !f.read_only) ?? [];
  const headers = useCallback(() => ({ Authorization: 'Bearer ' + authToken }), [authToken]);
  const waitNotice = useCallback((seconds: number) => setNotice('Máy chủ đang điều tiết tải. Tự thử lại sau ' + Math.ceil(seconds) + ' giây.'), []);
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [ownerKey, authToken]);
  const transfer = useCallback((path: string, init: RequestInit) => {
    const bound = lifetime.current;
    if (activeOwnerRef.current !== ownerKey || !bound || bound.signal.aborted)
      throw new DOMException('Phiên doanh nghiệp đã đổi', 'AbortError');
    const signal = init.signal ? AbortSignal.any([init.signal, bound.signal]) : bound.signal;
    return fetchWithRateLimitRetry(path, { ...init, signal }, waitNotice, documentFetch);
  }, [documentFetch, waitNotice, ownerKey]);
  const api = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const value = await responseJson<T>(await transfer('/api/data-operations' + path, {
      ...init, headers: { ...headers(), ...init.headers },
    }));
    if (activeOwnerRef.current !== ownerKey) throw new DOMException('Phiên doanh nghiệp đã đổi', 'AbortError');
    return value;
  }, [headers, transfer, ownerKey]);
  const refresh = useCallback(async () => {
    if (!canUse) return;
    const rows = await api<Operation[]>('');
    setOperations(rows);
  }, [canUse, api]);
  const remember = (op: Operation) => {
    setOperations(old => [op, ...old.filter(item => item.id !== op.id)]);
    setSelectedId(op.id);
  };

  useEffect(() => {
    const open = (event: Event) => {
      const next = (event as CustomEvent<DataOperationRequest | null>).detail;
      if (!workspaceActive || !next || next.ownerKey !== ownerKey) return;
      setRequest(next); setKind(next.kind); setDocKey(keyFor(next.app, next.doctype)); setQuery(next.query);
      setSelectedId(null); setPreview(null); setPreviewId(null); setResult(null); setPage(0);
      setSampleValidation(null); setError(''); setNotice('');
    };
    window.addEventListener('ovf:open-data-operations', open);
    return () => window.removeEventListener('ovf:open-data-operations', open);
  }, [ownerKey, workspaceActive]);
  useEffect(() => {
    if (!canUse) return;
    void api<Limits>('/limits').then(setLimits).catch(e => setError(String(e)));
    void refresh().catch(e => setError(String(e)));
    let stopped = false;
    const timer = window.setInterval(() => { if (!stopped) void refresh().catch(() => undefined); }, 4000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [api, refresh, canUse]);
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    if (identityRef.current === ownerKey) return;
    identityRef.current = ownerKey;
    abortRef.current?.abort(); setRequest(null); setSelectedId(null); setOperations([]); setPreview(null); setPreviewId(null); setResult(null); setSampleValidation(null);
    setQuery(undefined); setDocKey(''); setMapping({}); setNotice(''); setError(''); setLimits(null);
    setAttentionOnly(false);
    setUtcOffset('');
  }, [ownerKey]);
  useEffect(() => setUtcOffset(''), [selectedId]);

  async function loadPreview(op: Operation) {
    if (previewLoading.current === op.id) return;
    previewLoading.current = op.id;
    try {
      const sample = await api<Preview>('/' + op.id + '/preview', { method: 'POST' });
      const currentDoc = docs.find(d => d.app === op.app && d.name === op.doctype);
      const fields = currentDoc?.fields.filter(f => !f.read_only) ?? [];
      const choices: Record<string, string> = {};
      for (const column of sample.columns) {
        const field = fields.find(f => normalizeSearchText(f.name) === normalizeSearchText(column) || normalizeSearchText(f.label) === normalizeSearchText(column));
        if (field) choices[column] = field.name;
      }
      setPreview(sample); setPreviewId(op.id); setMapping(choices); setSampleValidation(null);
    } finally { previewLoading.current = null; }
  }
  useEffect(() => {
    if (selected?.kind === 'import' && selected.status === 'ready' && previewId !== selected.id) {
      void loadPreview(selected).catch(e => setError(String(e)));
    }
  }, [selected?.id, selected?.status, previewId]);

  async function selectSheet(sheet: string) {
    if (!selected) return;
    setBusy(true); setError(''); setSampleValidation(null);
    try {
      const op = await api<Operation>('/' + selected.id + '/sheet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sheet }) });
      remember(op); await loadPreview(op);
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  async function stageFile(file: File, existing?: Operation, source?: DataOperationRequest) {
    if (!canUse || !(source ? docs.find(d => d.app === source.app && d.name === source.doctype) : doc)) return;
    const target = source ? docs.find(d => d.app === source.app && d.name === source.doctype)! : doc!;
    const format = file.name.toLowerCase().endsWith('.xlsx') ? 'xlsx' : file.name.toLowerCase().endsWith('.csv') ? 'csv' : '';
    if (!format) { setError('Chọn tệp CSV hoặc XLSX.'); return; }
    const max = format === 'xlsx' ? limits?.limits.xlsx_compressed_bytes : limits?.limits.max_upload_bytes;
    if (max && file.size > max) { setError('Tệp vượt hạn mức ' + bytesText(max) + (format === 'xlsx' ? '. Dùng CSV để xử lý tệp lớn hơn.' : '.')); return; }
    if (existing && (existing.file_size !== file.size || existing.filename !== file.name)) { setError('Chọn lại đúng tệp đã tải lên, cùng tên và kích thước.'); return; }
    setBusy(true); setError(''); setNotice(''); setTransferBytes(0); setTransferTotal(file.size);
    const controller = new AbortController(); abortRef.current = controller;
    try {
      let op = existing ?? await api<Operation>('', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ kind: 'import', app: target.app, doctype: target.name, filename: file.name, file_size: file.size, format, idempotency_key: source?.nonce ?? crypto.randomUUID() }),
      });
      remember(op);
      const chunkSize = limits?.upload_chunk_bytes ?? 1024 * 1024;
      // Re-send staged chunks too: the server proves the selected file still matches every stored byte.
      for (let offset = 0, sequence = 0; offset < file.size; offset += chunkSize, sequence += 1) {
        if (controller.signal.aborted) throw new DOMException('Đã dừng tải lên', 'AbortError');
        op = await api<Operation>('/' + op.id + '/upload/' + sequence, {
          method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: file.slice(offset, offset + chunkSize), signal: controller.signal,
        });
        remember(op); setTransferBytes(Math.min(file.size, offset + chunkSize));
      }
      setNotice('Đã tải đủ tệp. Kiểm tra ánh xạ và mẫu dữ liệu trước khi nhập.');
      await loadPreview(op);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(String(e));
      else setNotice('Đã dừng tải lên. Tệp đã lưu trên máy chủ có thể tiếp tục sau khi chọn lại tệp.');
    } finally { setBusy(false); abortRef.current = null; void refresh().catch(() => undefined); }
  }
  async function createReport(source?: DataOperationRequest) {
    const target = source ? docs.find(d => d.app === source.app && d.name === source.doctype) : doc;
    if (!target || !canUse) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const definition = source?.query ?? query ?? { app: target.app, doctype: target.name, columns: [], sort_by: 'updated_at', sort_dir: 'desc' };
      let op = await api<Operation>('', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: source?.kind ?? kind, app: target.app, doctype: target.name, query: definition, idempotency_key: source?.nonce ?? crypto.randomUUID() }),
      });
      if (op.status === 'ready') op = await api<Operation>('/' + op.id + '/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      remember(op);
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  useEffect(() => {
    if (!workspaceActive || !canUse || !request?.nonce || handledRequest.current === request.nonce || !docs.some(d => d.app === request.app && d.name === request.doctype)) return;
    const nonce=request.nonce;
    // A Strict Mode effect replay aborts transfers on cleanup. Only consume the
    // nonce once this mount has survived cleanup, in its original tenant.
    let cancelled=false;
    queueMicrotask(()=>{
      if(cancelled || activeOwnerRef.current!==ownerKey || !claimDataOperation(ownerKey,nonce))return;
      handledRequest.current = nonce;
      if (request.file) void stageFile(request.file, undefined, request);
      else if (request.autoStart && request.kind !== 'import') void createReport(request);
    });
    return ()=>{cancelled=true;};
  }, [request, canUse, docs, ownerKey, workspaceActive]);

  function chosenMapping() {
    const chosen = Object.fromEntries(Object.entries(mapping).filter(([, value]) => value));
    if (!Object.keys(chosen).length) throw new Error('Ánh xạ ít nhất một cột nguồn.');
    if (new Set(Object.values(chosen)).size !== Object.values(chosen).length) throw new Error('Mỗi trường đích chỉ nhận một cột nguồn.');
    return chosen;
  }
  async function validateSample() {
    if (!selected || !preview) return;
    setBusy(true); setError('');
    try {
      const body = { batch_id: selected.id, rows: preview.rows, mapping: chosenMapping(), source_utc_offset: sourceUtcOffset };
      const sample = await responseJson<SampleValidation>(await transfer('/api/docs/' + encodeURIComponent(selected.app) + '/' + encodeURIComponent(selected.doctype) + '/import/preview', {
        method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }));
      setSampleValidation(sample);
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  async function action(name: 'start' | 'cancel' | 'resume') {
    if (!selected) return;
    setBusy(true); setError('');
    try {
      const body = name === 'start' ? {
        mapping: selected.kind === 'import' ? chosenMapping() : undefined,
        source_utc_offset: sourceUtcOffset,
      } : undefined;
      remember(await api<Operation>('/' + selected.id + '/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }));
      setPage(0);
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  async function remove() {
    if (!selected) return;
    setBusy(true); setError('');
    try {
      const response = await transfer('/api/data-operations/' + selected.id, { method: 'DELETE', headers: headers() });
      if (!response.ok) await responseJson(response);
      setOperations(old => old.filter(op => op.id !== selected.id)); setSelectedId(null); setResult(null); setPreview(null);
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  async function loadRows(next = page) {
    if (!selected) return;
    setError('');
    try { setResult(await api<RowPage>('/' + selected.id + '/rows?offset=' + next * 50 + '&limit=50')); setPage(next); }
    catch (e) { setError(String(e)); }
  }
  async function download(artifact: 'result' | 'errors') {
    if (!selected) return;
    let target: WritableFileTarget | null = null;
    const filename = 'data-' + selected.id + '-' + artifact + '.csv';
    setError('');
    try {
      target = await beginFileDownload(filename);
      setBusy(true); setTransferBytes(0); setTransferTotal(null);
      const controller = new AbortController(); abortRef.current = controller;
      const response = await transfer('/api/data-operations/' + selected.id + '/download?artifact=' + artifact, { headers: headers(), signal: controller.signal });
      await saveResponseToFile(response, filename, target, (bytes, total) => { setTransferBytes(bytes); setTransferTotal(total); });
      setNotice('Đã tải đủ tệp kết quả.');
    } catch (e) {
      await target?.abort().catch(() => undefined);
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(String(e));
    } finally { setBusy(false); abortRef.current = null; }
  }
  if (!canUse) return <section className="panel-page"><h2>Tác vụ dữ liệu</h2><Alert content="Đăng nhập vào doanh nghiệp để nhập, xuất và tạo báo cáo." /></section>;
  return <section className="panel-page wb-data-operations">
    <div className="panel-heading"><div><h2>Tác vụ dữ liệu</h2><p>Nhập tệp lớn, tạo báo cáo và xuất toàn bộ kết quả. Tác vụ tiếp tục trên máy chủ khi bạn đóng tab.</p></div>
      <Button onClick={() => { setSelectedId(null); setPreview(null); setResult(null); setSampleValidation(null); setRequest(null); setError(''); }}>Tác vụ mới</Button></div>
    {error && <Alert type="error" content={error} />}
    {notice && <Alert type="info" content={notice} />}
    {limits && !limits.worker_enabled && <Alert type="warning" content="Bộ xử lý nền chưa được bật trên máy chủ. Tác vụ sẽ chờ đến khi quản trị viên bật dịch vụ xử lý nền." />}
    {busy && <div aria-live="polite" className="wb-transfer-progress"><progress max={transferTotal ?? undefined} value={transferTotal ? transferBytes : undefined} />
      <span>{transferBytes ? bytesText(transferBytes) + (transferTotal ? ' / ' + bytesText(transferTotal) : '') : 'Đang xử lý…'}</span>
      {abortRef.current && <Button size="small" onClick={() => abortRef.current?.abort()}>Dừng truyền tệp</Button>}</div>}
    {!selected && <div className="wb-operation-create">
      <label>Loại tác vụ<select className="control" value={kind} disabled={busy} onChange={e => { setKind(e.target.value as DataOperationKind); setQuery(undefined); }}>
        <option value="import">Nhập CSV / XLSX</option><option value="export">Xuất toàn bộ dữ liệu</option><option value="report">Báo cáo chạy nền</option>
      </select></label>
      <label>Loại bản ghi<select className="control" value={doc ? keyFor(doc.app, doc.name) : ''} disabled={busy} onChange={e => { setDocKey(e.target.value); setQuery(undefined); }}>
        {docs.map(d => <option key={keyFor(d.app, d.name)} value={keyFor(d.app, d.name)}>{d.app} · {d.label}</option>)}
      </select></label>
      {kind === 'import' ? <label className="wb-file-button">Chọn và tải tệp CSV / XLSX<input aria-label="Tệp nhập chạy nền" type="file" accept=".csv,.xlsx" disabled={busy || !doc} onChange={e => { const file = e.target.files?.[0]; if (file) void stageFile(file); e.target.value = ''; }} /></label>
        : <Button type="primary" disabled={busy || !doc} onClick={() => void createReport()}>Tạo tác vụ chạy nền</Button>}
      {query && <p>Giữ nguyên cột, bộ lọc, cách nhóm và phép tổng hợp từ trình thiết kế báo cáo.</p>}
      {limits && <p className="mono-muted">CSV đến {bytesText(limits.limits.max_upload_bytes)}; XLSX đến {bytesText(limits.limits.xlsx_compressed_bytes)}; tối đa {limits.limits.max_rows.toLocaleString('vi-VN')} dòng. Tệp trung gian hết hạn sau {limits.limits.retention_hours} giờ.</p>}
    </div>}
    {selected && <div className="wb-operation-detail">
      <div className="panel-actions"><h3>{selected.filename ?? selected.app + ' · ' + selected.doctype}</h3><Tag color={complete(selected) ? 'green' : selected.status === 'failed' ? 'red' : 'blue'}>{labels[selected.status]}</Tag></div>
      <p>{phases[selected.progress.phase] ?? selected.progress.phase} · {selected.progress.processed_rows.toLocaleString('vi-VN')} bản ghi đã xử lý{selected.progress.total_rows !== null ? ' / ' + selected.progress.total_rows.toLocaleString('vi-VN') : ''}</p>
      {selected.kind === 'import' && <p>{selected.progress.succeeded_rows.toLocaleString('vi-VN')} dòng đã ghi; {selected.progress.failed_rows.toLocaleString('vi-VN')} dòng lỗi. Hủy tác vụ không xóa các dòng đã ghi.</p>}
      <p className="mono-muted">Hết hạn: {new Date(selected.expires_at).toLocaleString('vi-VN')}</p>
      <p className="mono-muted">Mã tác vụ <code>{selected.id}</code></p>
      {selected.error && <Alert type="error" content={selected.error} />}
      <div className="panel-actions">
        {selected.status === 'uploading' && <label className="wb-file-button">Chọn lại tệp để tiếp tục<input aria-label="Tiếp tục tải tệp" type="file" accept=".csv,.xlsx" disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (file) void stageFile(file, selected); e.target.value = ''; }} /></label>}
        {selected.status === 'ready' && <Button type="primary" disabled={busy} onClick={() => void action('start')}>{selected.kind === 'import' ? 'Bắt đầu nhập dữ liệu' : 'Bắt đầu tác vụ'}</Button>}
        {(selected.status === 'paused' || selected.status === 'cancelled') && <Button disabled={busy} onClick={() => void action('resume')}>Tiếp tục từ điểm đã lưu</Button>}
        {['uploading', 'ready', 'queued', 'running', 'paused'].includes(selected.status) && <Button disabled={busy} status="warning" onClick={() => void action('cancel')}>Hủy tác vụ</Button>}
        {(complete(selected) || selected.status === 'failed' || selected.status === 'cancelled' || selected.status === 'ready' || selected.status === 'uploading') && <Button disabled={busy} onClick={() => void remove()}>Xóa tệp trung gian</Button>}
        {(complete(selected) || selected.kind === 'import' && selected.progress.result_rows > 0) && <Button onClick={() => void loadRows(0)}>Xem kết quả từng dòng</Button>}
        {complete(selected) && <Button disabled={busy} onClick={() => void download('result')}>Tải toàn bộ kết quả CSV</Button>}
        {complete(selected) && selected.progress.error_bytes > 0 && <Button disabled={busy} onClick={() => void download('errors')}>Tải danh sách lỗi</Button>}
      </div>
      {selected.kind === 'import' && selected.status === 'ready' && previewId === selected.id && preview && <>
        {preview.sheets.length > 0 && <label>Trang tính<select className="control" disabled={busy} value={selected.sheet ?? preview.sheets[0]} onChange={e => void selectSheet(e.target.value)}>{preview.sheets.map(sheet => <option key={sheet} value={sheet}>{sheet}</option>)}</select></label>}
        <h3>Ánh xạ cột</h3><p>Cột để “Bỏ qua” sẽ không được nhập. Mỗi trường đích chỉ nhận một cột nguồn.</p>
        {selectedWorkbook && <WorkbookUtcOffset value={utcOffset} disabled={busy} onChange={value => {
          setUtcOffset(value);
          setSampleValidation(null);
        }} />}
        <div className="wb-operation-mapping">{preview.columns.map(column => <label key={column}>{column}<select className="control" value={mapping[column] ?? ''} onChange={e => { setMapping(old => ({ ...old, [column]: e.target.value })); setSampleValidation(null); }}>
          <option value="">Bỏ qua</option>{eligible.map(field => <option key={field.name} value={field.name}>{field.label} ({field.name})</option>)}
        </select></label>)}</div>
        <Button disabled={busy || !preview.rows.length} onClick={() => void validateSample()}>Kiểm tra {preview.rows.length} dòng mẫu</Button>
        {sampleValidation && <Alert type={sampleValidation.failed_rows ? 'warning' : 'success'} content={sampleValidation.valid_rows + ' dòng mẫu hợp lệ; ' + sampleValidation.failed_rows + ' dòng có lỗi.'} />}
        {sampleValidation?.rows.filter(row => row.errors.length).map(row => <p key={row.row}>Dòng {row.row}: {row.errors.map(e => (e.field ? e.field + ': ' : '') + e.message).join('; ')}</p>)}
        {preview.warnings.map(warning => <p className="mono-muted" key={warning}>{warning}</p>)}
        <div className="wb-data-table-wrap"><table><thead><tr>{preview.columns.map(column => <th key={column}>{column}</th>)}</tr></thead><tbody>{preview.rows.slice(0,5).map((row,index) => <tr key={index}>{preview.columns.map(column => <td key={column}>{displayValue(row[column])}</td>)}</tr>)}</tbody></table></div>
      </>}
      {result && <><h3>Kết quả · {result.total.toLocaleString('vi-VN')} dòng</h3>
        <div className="wb-data-table-wrap"><table><thead><tr>{result.columns.map(column => <th key={column}>{column}</th>)}</tr></thead><tbody>{result.rows.map((row,index) => <tr key={index}>{result.columns.map(column => <td key={column}>{displayValue(row[column])}</td>)}</tr>)}</tbody></table></div>
        <div className="panel-actions"><Button disabled={!page} onClick={() => void loadRows(page-1)}>Trang trước</Button><span>Trang {page+1}</span><Button disabled={(page+1)*50>=result.total} onClick={() => void loadRows(page+1)}>Trang sau</Button></div>
      </>}
    </div>}
    <div className="panel-actions">
      <h3>Tác vụ của bạn</h3>
      <label><input type="checkbox" checked={attentionOnly} onChange={event => setAttentionOnly(event.target.checked)} /> Chỉ xem tác vụ cần xử lý ({attention.length})</label>
    </div>
    {!shownOperations.length ? <p>{attentionOnly ? 'Chưa có tác vụ cần xử lý.' : 'Chưa có tác vụ.'}</p> : <div className="wb-data-table-wrap"><table><thead><tr><th>Tệp / Loại bản ghi</th><th>Trạng thái</th><th>Đã xử lý</th><th>Cập nhật</th></tr></thead>
      <tbody>{shownOperations.map(op => <tr key={op.id}><td><button className="wb-operation-link" onClick={() => { setSelectedId(op.id); setKind(op.kind); setDocKey(keyFor(op.app,op.doctype)); setResult(null); setPreview(null); setPreviewId(null); setSampleValidation(null); setPage(0); }}>{op.filename ?? op.app + ' · ' + op.doctype}</button></td><td>{labels[op.status]}</td><td>{op.progress.processed_rows.toLocaleString('vi-VN')}</td><td>{new Date(op.updated_at).toLocaleString('vi-VN')}</td></tr>)}</tbody></table></div>}
  </section>;
}
