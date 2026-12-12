import React, { useEffect, useState } from 'react';
import { Alert, Button, Empty, Input, Spin } from '@arco-design/web-react';
import { IconCloud, IconFile, IconFileImage, IconFilePdf, IconLaunch, IconRefresh, IconSearch, IconUpload } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import type { AttachmentRecord } from '../types';
import { request } from '../workItems';
import { useWorkHome } from './WorkHome';
import { AttachmentPreview } from './AttachmentPreview';
import { formatBytes } from './AttachmentsSection';

type Page = { items: AttachmentRecord[]; next?: string };
type Target = { app: string; doctype: string; id: string; title: string; doc_no?: string };

function Upload({ token, done }: { token: string; done: () => void }) {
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
      <input type="file" aria-label="Chọn tệp tải lên" disabled={busy} onChange={e => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
      {busy && <Spin />}</div> : <>
      <Input allowClear maxLength={200} value={query} onChange={setQuery} placeholder="Tìm tên hoặc mã phiếu (ít nhất 2 ký tự)" />
      {hits?.map(row => <Button key={row.id} type="text" onClick={() => setDoc(row)}>{row.doc_no} {row.title}</Button>)}
      {hits?.length === 0 && <p>Không tìm thấy phiếu phù hợp.</p>}
    </>}
    {error && <Alert type="error" content={error} />}
  </div>;
}

function Library({ token }: { token: string }) {
  const { metadata, openDocument, activePanelId } = useWorkbench();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<Page>();
  const [before, setBefore] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(true);
  const [revision, setRevision] = useState(0);
  const [upload, setUpload] = useState(false);
  const [preview, setPreview] = useState<AttachmentRecord>();
  const refresh = (text: string) => {
    setQuery(text); setPage(undefined); setPreview(undefined); setBefore(''); setRevision(n => n + 1);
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
  return <section className="ovf-welcome" aria-label="Kho tệp dùng chung">
    <div className="ovf-bulletin">
      <header className="ovf-app-title"><IconCloud /><div><h1>OpenVietCloud</h1><p>Kho tệp dùng chung · Theo quyền đọc phiếu</p></div></header>
      <div className="ovf-cloud-tools">
        <Input allowClear prefix={<IconSearch />} placeholder="Tìm theo tên tệp" maxLength={200} value={query} onChange={refresh}/>
        <Button icon={<IconRefresh />} aria-label="Làm mới kho tệp" onClick={() => refresh(query)} />
        <Button type="primary" icon={<IconUpload />} onClick={() => setUpload(!upload)}>{upload ? 'Đóng' : 'Tải lên'}</Button>
      </div>
      {upload && <Upload token={token} done={() => { setUpload(false); refresh(''); }}/>}
      {preview && <AttachmentPreview key={preview.id} token={token} id={preview.id} filename={preview.filename} onClose={() => setPreview(undefined)} />}
      <h2>{query ? 'Kết quả tìm kiếm' : 'Tệp gần đây'}</h2>
      {page?.items.map(file => {
        const Icon = file.content_type.startsWith('image/') ? IconFileImage : file.content_type === 'application/pdf' ? IconFilePdf : IconFile;
        const source = metadata.getDocType(file.app, file.doctype)?.label || file.doctype;
        return <div className="ovf-cloud-row" key={file.id}>
          <button type="button" onClick={() => setPreview(file)}><Icon /><span>{file.filename}
            <small>{formatBytes(file.size_bytes)} · {file.created_by} · {new Date(file.created_at).toLocaleDateString('vi-VN')}</small>
          </span></button>
          <Button type="text" title={'Mở phiếu ' + source} disabled={!metadata.getDocType(file.app, file.doctype)}
            onClick={() => openDocument?.(file.app, file.doctype, file.document_id)}>{source} <IconLaunch /></Button>
        </div>;
      })}
      {error ? <Alert type="error" content="Không thể đọc kho tệp. Hãy thử làm mới." /> : busy ? <Spin /> :
        !page?.items.length ? <Empty description={query ? 'Không tìm thấy tệp phù hợp.' : 'Chưa có tệp nào bạn có thể xem.'} /> :
        page.next && <Button onClick={() => setBefore(page.next!)}>Xem thêm tệp</Button>}
    </div>
  </section>;
}

export function CloudPanel() {
  const { active } = useWorkHome();
  const { authToken, principal } = useWorkbench();
  return active && authToken && principal ? <Library token={authToken} key={principal.tenant_id + ':' + principal.user_id} /> : null;
}
