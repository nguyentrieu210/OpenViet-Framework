import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Input, Tag } from '@arco-design/web-react';
import { useWorkbench } from '../WorkbenchContext';
import { beginFileDownload, saveResponseToFile, type WritableFileTarget } from '../downloads';
import { fetchWithRateLimitRetry } from '../transferRequest';

type Manifest = { format: string; tenant_id: string; tables: Record<string, number>; chunk_count: number; byte_count: number; chain_sha256: string; captured_at: string };
type Archive = { id: string; label: string; status: string; phase: string; rows: number; bytes: number; chunks: number; error: string | null; updated_at: string; manifest: Manifest | null };
const labels: Record<string, string> = { queued: 'Đang chờ', running: 'Đang xử lý', ready: 'Sẵn sàng', uploading: 'Đang tải lên', restore_queued: 'Chờ khôi phục', restored: 'Đã khôi phục', failed: 'Cần xử lý', cancelled: 'Đã dừng' };
const size = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MiB`;

async function* archiveLines(file: File) {
  const reader = file.stream().getReader(); const decoder = new TextDecoder(); let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read(); buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (line.length > 12 * 1024 * 1024) throw new Error('Một phần của tệp sao lưu vượt kích thước cho phép.');
        if (line.trim()) yield JSON.parse(line) as Record<string, unknown>;
      }
      if (buffer.length > 12 * 1024 * 1024) throw new Error('Tệp sao lưu không đúng định dạng.');
      if (done) { if (buffer.trim()) throw new Error('Tệp sao lưu bị cắt giữa chừng.'); break; }
    }
  } finally { await reader.cancel(); reader.releaseLock(); }
}

export function BackupArchivesPanel() {
  const { authToken, principal } = useWorkbench();
  const latestToken = useRef(authToken); latestToken.current = authToken;
  const [rows, setRows] = useState<Archive[]>([]); const [offset, setOffset] = useState(0);
  const [label, setLabel] = useState(''); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false); const uploadAbort = useRef<AbortController | null>(null);
  const request = useCallback(async (path: string, init: RequestInit = {}) => {
    const res = await fetchWithRateLimitRetry(`/api/backup-archives${path}`, { ...init, headers: { Authorization: `Bearer ${authToken}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } }, seconds => setNotice(`Máy chủ đang điều tiết lượt yêu cầu. Tự tiếp tục sau ${seconds} giây.`));
    if (!res.ok) { const body = await res.json().catch(() => ({})) as { message?: string }; throw new Error(body.message || `Không thực hiện được yêu cầu (${res.status}).`); }
    return res;
  }, [authToken]);
  const refresh = useCallback(async () => {
    if (!authToken) return;
    const next = await (await request(`?offset=${offset}&limit=30`)).json() as Archive[];
    if (latestToken.current === authToken) setRows(next);
  }, [authToken, offset, request]);
  useEffect(() => { setRows([]); void refresh().catch(e => setError(String(e))); return () => uploadAbort.current?.abort(); }, [refresh]);
  const active = rows.some(r => ['queued', 'running', 'restore_queued'].includes(r.status));
  useEffect(() => { if (!active) return; const timer = window.setInterval(() => void refresh().catch(e => setError(String(e))), 2000); return () => window.clearInterval(timer); }, [active, refresh]);
  const perform = async (task: () => Promise<void>) => { setError(''); setNotice(''); setBusy(true); try { await task(); await refresh(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  const startWorker = async () => { await request('/run', { method: 'POST' }); };
  const create = () => perform(async () => { await request('', { method: 'POST', body: JSON.stringify({ label: label.trim() || 'Sao lưu doanh nghiệp' }) }); setLabel(''); await startWorker(); });
  const action = (row: Archive, name: string) => perform(async () => {
    if (name === 'restore' && !window.confirm(`Khôi phục “${row.label}”? Hệ thống sẽ bổ sung bản ghi còn thiếu và từ chối bản ghi hiện có bị xung đột.`)) return;
    await request(`/${row.id}/actions/${name}`, { method: 'POST' });
    if (name === 'restore' || name === 'resume') await startWorker();
  });
  const download = async (row: Archive) => {
    const filename = `tenant-${row.id}.ovfb`;
    let target: WritableFileTarget | null;
    try { target = await beginFileDownload(filename); }
    catch (e) { if (e instanceof DOMException && e.name === 'AbortError') return; setError(String(e)); return; }
    await perform(async () => {
      try {
        const response = await request(`/${row.id}/download`);
        await saveResponseToFile(response, filename, target, (received, total) => setNotice(`Đã tải ${size(received)}${total ? ` / ${size(total)}` : ''}`));
        setNotice('Đã lưu tệp sao lưu.');
      } catch (e) { if (target && !target.locked) await target.abort().catch(() => {}); throw e; }
    });
  };
  const upload = (file: File) => perform(async () => {
    const controller = new AbortController(); uploadAbort.current = controller;
    let manifest: Manifest | null = null; let archive: Archive | null = null; let count = 0; let ended = false; let checkpoint = '';
    try {
      for await (const item of archiveLines(file)) {
        if (controller.signal.aborted) throw new Error('Đã dừng tải lên. Chọn lại cùng tệp để tiếp tục.');
        if (!manifest) {
          if (item.type !== 'manifest') throw new Error('Tệp thiếu thông tin sao lưu.');
          manifest = item.manifest as Manifest;
          if (manifest.format !== 'ovf-tenant-archive/3' || manifest.tenant_id !== principal?.tenant_id) throw new Error('Tệp sao lưu không thuộc doanh nghiệp đang chọn.');
          checkpoint = `ovf:archive-upload:${manifest.tenant_id}:${manifest.chain_sha256}`;
          const old = localStorage.getItem(checkpoint);
          if (old) { try { archive = await (await request(`/${old}`)).json() as Archive; } catch { localStorage.removeItem(checkpoint); } }
          if (archive && ['failed', 'cancelled'].includes(archive.status)) archive = await (await request(`/${archive.id}/actions/resume`, { method: 'POST' })).json() as Archive;
          if (archive && ['ready', 'restored'].includes(archive.status)) { setNotice('Tệp này đã được tải lên và xác minh.'); return; }
          if (!archive || archive.status !== 'uploading') { archive = await (await request('', { method: 'POST', body: JSON.stringify({ label: file.name.replace(/\.ovfb$/i, ''), import_manifest: manifest }) })).json() as Archive; localStorage.setItem(checkpoint, archive.id); }
          continue;
        }
        if (ended) throw new Error('Tệp có dữ liệu thừa sau phần kết thúc.');
        if (item.type === 'end') { if (item.chain_sha256 !== manifest.chain_sha256) throw new Error('Checksum kết thúc không khớp.'); ended = true; continue; }
        if (item.type !== 'chunk' || !archive) throw new Error('Tệp không đúng thứ tự các phần.');
        const chunk = item.chunk as { index: number };
        if (chunk.index !== count) throw new Error('Tệp thiếu phần dữ liệu.');
        if (count >= archive.chunks) await request(`/${archive.id}/chunks/${count}`, { method: 'PUT', body: JSON.stringify(chunk), signal: controller.signal });
        count += 1; setNotice(`Đang tải lên: ${count.toLocaleString('vi-VN')} / ${manifest.chunk_count.toLocaleString('vi-VN')} phần`);
      }
      if (!manifest || !archive || !ended || count !== manifest.chunk_count) throw new Error('Tệp sao lưu chưa đầy đủ.');
      await request(`/${archive.id}/actions/finalize`, { method: 'POST' });
      localStorage.removeItem(checkpoint); await startWorker(); setNotice('Đã tải lên toàn bộ tệp. Hệ thống đang xác minh bản sao lưu.');
    } finally { uploadAbort.current = null; }
  });
  return <Card title="Sao lưu theo tác vụ nền" className="backup-archives">
    <p>Sao lưu dữ liệu và tệp đính kèm theo từng phần. Bạn có thể tiếp tục tải lên sau gián đoạn; hệ thống xác minh toàn bộ trước khi khôi phục.</p>
    {error && <Alert type="error" content={error} style={{ marginBottom: 12 }} />}
    {notice && <Alert type="info" content={notice} style={{ marginBottom: 12 }} />}
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
      <Input aria-label="Tên bản sao lưu nền" value={label} onChange={setLabel} placeholder="Tên bản sao lưu" style={{ width: 260 }} />
      <Button type="primary" loading={busy} onClick={() => void create()}>Tạo bản sao lưu nền</Button>
      <label className="arco-btn arco-btn-secondary"><span>Nhập tệp sao lưu</span><input aria-label="Nhập tệp sao lưu lớn" type="file" accept=".ovfb,application/x-ndjson" disabled={busy} style={{ width: 180, marginLeft: 8 }} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void upload(file); }} /></label>
      {busy && uploadAbort.current && <Button onClick={() => uploadAbort.current?.abort()}>Dừng tải lên</Button>}
      <Button disabled={busy} onClick={() => void perform(startWorker)}>Chạy tác vụ chờ</Button>
      <Button disabled={busy} onClick={() => void perform(refresh)}>Làm mới</Button>
    </div>
    <div style={{ overflowX: 'auto' }}><table className="data-table"><thead><tr><th>Tên bản sao lưu</th><th>Trạng thái</th><th>Dữ liệu</th><th>Cập nhật</th><th>Thao tác</th></tr></thead><tbody>
      {rows.map(row => <tr key={row.id}><td>{row.label}{row.error && <div className="form-error">{row.error}</div>}</td><td><Tag color={['ready', 'restored'].includes(row.status) ? 'green' : row.status === 'failed' ? 'red' : 'blue'}>{labels[row.status] || row.status}</Tag></td><td>{row.rows.toLocaleString('vi-VN')} dòng · {size(row.bytes)} · {row.chunks} phần</td><td>{new Date(row.updated_at).toLocaleString('vi-VN')}</td><td><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {['ready', 'restored'].includes(row.status) && <><Button size="small" disabled={busy} onClick={() => void download(row)}>Tải tệp</Button><Button size="small" disabled={busy} onClick={() => void action(row, 'restore')}>Khôi phục</Button></>}
        {['queued', 'running', 'restore_queued', 'uploading'].includes(row.status) && <Button size="small" disabled={busy} onClick={() => void action(row, 'cancel')}>Dừng</Button>}
        {['failed', 'cancelled'].includes(row.status) && <Button size="small" disabled={busy} onClick={() => void action(row, 'resume')}>Tiếp tục</Button>}
        {!['queued', 'running', 'restore_queued'].includes(row.status) && <Button size="small" status="danger" disabled={busy} onClick={() => void perform(async () => { if (window.confirm(`Xóa bản sao lưu “${row.label}”?`)) await request(`/${row.id}`, { method: 'DELETE' }); })}>Xóa bản sao lưu</Button>}
      </div></td></tr>)}
      {!rows.length && <tr><td colSpan={5}>Chưa có bản sao lưu nền.</td></tr>}
    </tbody></table></div>
    <div style={{ display: 'flex', gap: 8, marginTop: 12 }}><Button disabled={offset === 0 || busy} onClick={() => setOffset(v => Math.max(0, v - 30))}>Trước</Button><Button disabled={rows.length < 30 || busy} onClick={() => setOffset(v => v + 30)}>Tiếp</Button></div>
  </Card>;
}
