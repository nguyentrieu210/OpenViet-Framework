import React, { useEffect, useState } from 'react';
import { Alert, Button, Empty, Input, Spin } from '@arco-design/web-react';
import { IconDownload, IconFile, IconFileImage, IconFilePdf, IconLaunch, IconRefresh, IconSearch, IconUpload } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import type { AttachmentRecord } from '../types';
import { downloadBlob } from '../dataQuery';
import { request, workParticipant } from '../workItems';
import { useWorkHome } from './WorkHome';
import { PersonalDrive } from './PersonalDrive';
import { AttachmentPreview } from './AttachmentPreview';
import { gisServerId, serviceOrigin, useServiceApps } from '../ServiceApps';
import { formatBytes } from './AttachmentsSection';

type Provider = {id:string; label:string; kind:string; default:boolean};
type Page = { items: (AttachmentRecord & {provider?:string})[]; next?: string };
type Target = { app: string; doctype: string; id: string; title: string; doc_no?: string };

function Upload({ token, done, providers }: { token: string; done: () => void; providers: Provider[] }) {
  const [provider, setProvider] = useState('');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Target[]>();
  const [doc, setDoc] = useState<Target>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setHits(undefined);
    setError('');
    if (query.trim().length < 2 || doc) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      request<{ items: Target[] }>('/api/search?' + new URLSearchParams({ q: query.trim(), limit: '10' }), token, controller.signal)
        .then(data => { if (!controller.signal.aborted) setHits(data.items); })
        .catch(() => { if (!controller.signal.aborted) setError('Không thể tìm phiếu.'); });
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [query, token, doc]);

  async function upload(file?: File) {
    if (!file || !doc || busy) return;
    if (file.size > 5242880) return setError('Tệp vượt quá giới hạn 5 MiB.');
    setBusy(true);
    setError('');
    try {
      const url = '/api/docs/' + [doc.app, doc.doctype, doc.id].map(encodeURIComponent).join('/') + '/attachments';
      const res = await fetch(url, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'x-filename-utf8': encodeURIComponent(file.name),
          ...(provider ? {'x-cloud-provider': provider} : {}),
          'content-type': file.type || 'application/octet-stream' }, body: file,
      });
      if (!res.ok) throw new Error();
      done();
    } catch { setError('Không tải lên được. Kiểm tra quyền sửa phiếu và thử lại.'); }
    finally { setBusy(false); }
  }
  return <div className="ovf-upload">
    <strong>Chọn phiếu để đính kèm tệp</strong>
    <p>Người có quyền đọc phiếu sẽ xem được tệp. Tối đa 5 MiB mỗi tệp.</p>
    {doc ? <div><Button type="text" disabled={busy} onClick={() => setDoc(undefined)}>{doc.doc_no} {doc.title} · Đổi phiếu</Button>
      <label className="ovf-provider">Lưu vào
        <select value={provider} disabled={busy} onChange={e => setProvider(e.target.value)}>
          <option value="">Tự động theo cấu hình ứng dụng</option>
          {providers.map(p => <option key={p.id} value={p.id}>{p.label}{p.default ? ' · Mặc định tổ chức' : ''}</option>)}
        </select>
      </label>
      <input type="file" aria-label="Chọn tệp tải lên" disabled={busy} onChange={e => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
      {busy && <Spin />}</div> : <>
      <Input allowClear maxLength={200} value={query} onChange={setQuery} placeholder="Tìm tên hoặc mã phiếu (ít nhất 2 ký tự)" />
      {hits?.map(row => <Button key={row.id} type="text" onClick={() => setDoc(row)}>{row.doc_no} {row.title}</Button>)}
      {hits?.length === 0 && <p>Không tìm thấy phiếu phù hợp.</p>}
    </>}
    {error && <Alert type="error" content={error} />}
  </div>;
}

function fileKind(file: AttachmentRecord) {
  if (file.content_type === 'application/pdf') return 'pdf';
  return file.content_type.startsWith('image/') ? 'image' : 'other';
}

function Library({ token }: { token: string }) {
  const { metadata, openDocument, activePanelId, principal, displayName } = useWorkbench();
  const [query, setQuery] = useState('');
  const [providers,setProviders] = useState<Provider[]>([]);
  const [providerError,setProviderError] = useState(false);
  const {rows} = useServiceApps(token);
  const server = rows.find(row => row.app_id === gisServerId);
  const origin = server && serviceOrigin(server);
  const [publishError,setPublishError] = useState('');
  const cleanup = React.useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), [origin, token]);
  const aerial = React.useRef<HTMLInputElement>(null);
  function publish(file: AttachmentRecord | File) {
    if (!origin) return;
    if (file instanceof File) {
      if (!/\.tiff?$/i.test(file.name) || !file.size || file.size > 64 * 1024 ** 3)
        return setPublishError('Chọn ảnh GeoTIFF tối đa 64 MiB. Máy chủ hỗ trợ tải phân đoạn nhận tối đa 64 GiB.');
      if (!window.confirm('Mở ' + file.name + ' trong ' + origin + ' để chọn dự án và tải ảnh vào kho GIS?' +
        (file.size > 64 * 1024 ** 2 ? ' Ảnh lớn hơn 64 MiB cần máy chủ hỗ trợ tải phân đoạn.' : ''))) return;
    } else if (!window.confirm('Gửi bản sao ' + file.filename + ' đến ' + origin + '? Sau khi xuất bản, người có quyền xem dự án GIS có thể xem lớp này độc lập với quyền trên phiếu.')) return;
    cleanup.current();
    setPublishError('');
    const popup = window.open(origin + '/__ovf/publish', '_blank');
    if (!popup) return setPublishError('Cho phép mở cửa sổ GIS Server rồi thử lại.');
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      cleanup.current();
      setPublishError('Quá thời gian kết nối GIS Server. Hãy đăng nhập rồi thử lại.');
    }, 180000);
    let multipart = false;
    const ready = async (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== popup) return;
      if (event.data === 'ovf:gis-multipart') { multipart = true; return; }
      if (event.data !== 'ovf:gis-ready') return;
      window.removeEventListener('message', ready);
      try {
        if (!multipart && (file instanceof File ? file.size : file.size_bytes) > 64 * 1024 ** 2) {
          popup.close();
          return setPublishError('Máy chủ GIS này chỉ nhận ảnh GeoTIFF tối đa 64 MiB.');
        }
        const headers = { Authorization: 'Bearer ' + token };
        const services = await request<typeof rows>('/api/marketplace/service-apps',token,controller.signal);
        if (!services.some(r => r.app_id === gisServerId && r.digest === server?.digest && serviceOrigin(r) === origin)) throw Error();
        // File is a browser-backed handle. Never buffer the entire raster.
        if (file instanceof File) {
          if (!controller.signal.aborted && !popup.closed) popup.postMessage({type:'ovf:gis-file',file},origin);
          return;
        }
        const result = await fetch('/api/attachments/' + encodeURIComponent(file.id) + '/download',
          {headers,signal:controller.signal,redirect:'error',cache:'no-store'});
        if (!result.ok) throw Error();
        const blob = await result.blob();
        if (controller.signal.aborted || popup.closed || blob.size !== file.size_bytes) throw Error();
        popup.postMessage({type:'ovf:gis-file',file:new File([blob],file.filename,{type:'image/tiff'})},origin);
      } catch { if (!controller.signal.aborted) setPublishError('Không gửi được ảnh. Kiểm tra quyền đọc phiếu và trạng thái GIS Server.'); }
      finally { if (!controller.signal.aborted) cleanup.current(); }
    };
    cleanup.current = () => { window.clearTimeout(timer); controller.abort(); window.removeEventListener('message',ready); };
    window.addEventListener('message',ready);
  }
  const [page, setPage] = useState<Page>();
  const [before, setBefore] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<Provider[]>('/api/cloud/providers',token,controller.signal).then(data => {
      if (!Array.isArray(data)) throw Error();
      if (!controller.signal.aborted) { setProviders(data); setProviderError(false); }
    }).catch(() => { if (!controller.signal.aborted) setProviderError(true); });
    return () => controller.abort();
  },[token,revision]);
  const [upload, setUpload] = useState(false);
  const [preview, setPreview] = useState<AttachmentRecord>();
  const [kind, setKind] = useState('');
  const [sort, setSort] = useState('recent');
  const [downloading, setDownloading] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const transfer = React.useRef<AbortController | undefined>(undefined);
  const previewHost = React.useRef<HTMLDivElement>(null);
  useEffect(() => () => transfer.current?.abort(), [token]);
  useEffect(() => {
    if (preview) previewHost.current?.scrollIntoView({ block: 'nearest' });
  }, [preview]);
  async function download(file: AttachmentRecord) {
    if (transfer.current) return;
    const controller = new AbortController();
    transfer.current = controller;
    setDownloadError('');
    setDownloading(file.id);
    try {
      const response = await fetch('/api/attachments/' + encodeURIComponent(file.id) + '/download', {
        headers: { Authorization: 'Bearer ' + token }, signal: controller.signal, redirect: 'error', cache: 'no-store',
      });
      if (!response.ok) throw Error();
      const blob = await response.blob();
      if (!controller.signal.aborted) downloadBlob(blob, file.filename);
    } catch {
      if (!controller.signal.aborted) setDownloadError('Không tải được tệp. Hãy kiểm tra quyền xem phiếu và thử lại.');
    } finally {
      transfer.current = undefined;
      setDownloading('');
    }
  }
  const files = React.useMemo(() => {
    const visible = (page?.items ?? []).filter(file => !kind || kind === fileKind(file));
    if (sort === 'name') visible.sort((a, b) => a.filename.localeCompare(b.filename, 'vi', {numeric: true}));
    if (sort === 'size') visible.sort((a, b) => b.size_bytes - a.size_bytes);
    return visible;
  }, [page, kind, sort]);
  const refresh = (text: string) => {
    setQuery(text); setPage(undefined); setPreview(undefined); setBefore('');
    if (text === query) setRevision(n => n + 1);
  };
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError(false);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: query.trim() });
      if (before) params.set('before', before);
      request<Page>('/api/cloud/files?' + params, token, controller.signal).then(data => {
        if (!Array.isArray(data.items)) throw new Error();
        if (!controller.signal.aborted) setPage(old => before && old ? { ...data, items: [...old.items, ...data.items] } : data);
      }).catch(() => { if (!controller.signal.aborted) setError(true); })
        .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    }, query && !before ? 250 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [token, query, before, revision]);
  const lastActive = React.useRef(activePanelId);
  useEffect(() => {
    if (activePanelId === 'cloud' && lastActive.current !== 'cloud' && !before) setRevision(n => n + 1);
    lastActive.current = activePanelId;
  }, [activePanelId, before]);
  return <div className="ovf-bulletin">
      <div className="ovf-cloud-tools">
        <div className="ovf-file-search"><Input allowClear aria-label="Tìm theo tên tệp" prefix={<IconSearch />} placeholder="Tìm theo tên tệp" maxLength={200} value={query} onChange={refresh}/></div>
        <Button icon={<IconRefresh />} aria-label="Làm mới kho tệp" title="Làm mới kho tệp" onClick={() => refresh(query)} />
        {origin && <>
          <input hidden type="file" accept=".tif,.tiff" ref={aerial} aria-label="Chọn ảnh flycam" onChange={e => {
            const f=e.target.files?.[0]; e.target.value=''; if (f) publish(f);
          }} />
          <Button icon={<IconUpload />} onClick={() => aerial.current?.click()}>Tải ảnh flycam</Button>
          <Button type="text" onClick={() => window.open(origin,'_blank','noopener,noreferrer')}>Kho ảnh GIS</Button>
        </>}
        <Button type="primary" icon={<IconUpload />} onClick={() => setUpload(!upload)}>{upload ? 'Đóng' : 'Tải lên'}</Button>
      </div>
      {providerError && <Alert type="warning" content="Chưa tải được danh sách kho. Tệp mới sẽ lưu theo cấu hình máy chủ." />}
      {providers.length > 1 && <details className="ovf-provider-list">
        <summary>{providers.length} kho lưu trữ</summary>
        {providers.map(p => <p key={p.id}>{p.label} · {p.kind === 's3' ? 'S3' : 'Hệ thống tệp'}{p.default ? ' · Mặc định tổ chức' : ''}</p>)}
      </details>}
      {publishError && <Alert type="error" content={publishError} />}
      {upload && <Upload providers={providers} token={token} done={() => { setUpload(false); setKind(''); setSort('recent'); refresh(''); }}/>}
      {preview && <div ref={previewHost}><AttachmentPreview key={preview.id} token={token} id={preview.id} filename={preview.filename} onClose={() => setPreview(undefined)} /></div>}
      <div className="ovf-cloud-filter">
        <strong aria-live="polite">{busy ? 'Đang tải…' : files.length + ' tệp'}{page?.next && ' trong ' + page.items.length + ' tệp đã tải'}</strong>
        <select aria-label="Lọc loại tệp" value={kind} onChange={e => { setKind(e.target.value); setPreview(undefined); }}>
          <option value="">Mọi loại tệp</option><option value="image">Hình ảnh</option><option value="pdf">PDF</option><option value="other">Tệp khác</option>
        </select>
        <select aria-label="Sắp xếp tệp" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="recent">Mới nhất</option><option value="name">Tên A–Z</option><option value="size">Lớn nhất</option>
        </select>
      </div>
      {downloadError && <Alert type="error" content={downloadError} />}
      {files.map(file => {
        const kind = fileKind(file);
        const Icon = kind === 'image' ? IconFileImage : kind === 'pdf' ? IconFilePdf : IconFile;
        const source = metadata.getDocType(file.app, file.doctype)?.label || file.doctype;
        return <div className="ovf-cloud-row" data-kind={kind} key={file.id}>
          <button type="button" aria-expanded={preview?.id === file.id} title={file.filename} onClick={() => setPreview(preview?.id === file.id ? undefined : file)}><Icon /><span><b>{file.filename}</b>
            <small>{providers.find(p => p.id === file.provider)?.label || file.provider || 'Kho chính'} · {formatBytes(file.size_bytes)} · {workParticipant(file.created_by, undefined, principal?.user_id, displayName)} · {new Date(file.created_at).toLocaleDateString('vi-VN')}</small>
          </span></button>
          {origin && /\.tiff?$/i.test(file.filename) && <Button onClick={() => publish(file)}>Xuất bản bản đồ</Button>}
          <Button type="text" title={'Mở phiếu ' + source} disabled={!metadata.getDocType(file.app, file.doctype)}
            onClick={() => openDocument?.(file.app, file.doctype, file.document_id)}>{source} <IconLaunch /></Button>
          <Button type="text" icon={<IconDownload />} title="Tải xuống" aria-label={'Tải xuống ' + file.filename}
            loading={downloading === file.id} disabled={!!downloading} onClick={() => void download(file)} />
        </div>;
      })}
      {error ? <Alert type="error" content="Không thể đọc kho tệp. Hãy thử làm mới." /> : busy ? <Spin /> :
        <>
          {!files.length && <Empty description={query || kind ? 'Không tìm thấy tệp phù hợp.' : 'Chưa có tệp nào bạn có thể xem.'} />}
          {page?.next && <Button onClick={() => setBefore(page.next!)}>Xem thêm tệp</Button>}
        </>}
    </div>;
}

export function CloudPanel({ initialTab = 'mine' }: { initialTab?: 'mine' | 'apps' } = {}) {
  const { active } = useWorkHome();
  const { authToken, principal } = useWorkbench();
  return active && authToken && principal ? <PersonalDrive initialTab={initialTab} tenant={principal.tenant_id} member={principal.user_id} token={authToken} key={principal.tenant_id + ':' + principal.user_id}><Library token={authToken}/></PersonalDrive> : null;
}
