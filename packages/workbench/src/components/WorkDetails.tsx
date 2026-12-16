import { formatMoney } from '../money';
import { AccountPhoto } from '../identity/AccountPhoto';
import { useEffect, useState } from 'react';
import { Button, Image, Tag } from '@arco-design/web-react';
import { IconArrowRight, IconDownload, IconFile, IconLaunch } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import type { AttachmentRecord, DocumentRecord } from '../types';
import { request, workParticipant, workStatus, type WorkItem } from '../workItems';

function gisUrl(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value, location.origin);
    if (url.protocol === 'https:' || url.origin === location.origin && url.protocol === 'http:') return url.href;
  } catch { /* Ignore malformed project references. */ }
}

async function attachment(file: AttachmentRecord, token: string, signal?: AbortSignal) {
  const response = await fetch('/api/attachments/' + encodeURIComponent(file.id) + '/download',
    { signal, headers: { Authorization: 'Bearer ' + token } });
  if (!response.ok) throw new Error();
  return response.blob();
}

function Evidence({ files, token }: { files: AttachmentRecord[]; token: string }) {
  const preview = files.find(file => /^image\/(png|jpeg|webp)$/.test(file.content_type) && file.size_bytes <= 8_388_608);
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!preview) return;
    const controller = new AbortController();
    let url = '';
    attachment(preview, token, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob.slice(0, blob.size, preview.content_type));
      setSrc(url);
    }).catch(() => { if (!controller.signal.aborted) setSrc(''); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [preview, token]);
  return src && preview ? <Image width="100%" src={src} alt={preview.filename} /> : null;
}

export function WorkDetails({ item }: { item: WorkItem }) {
  const { metadata, authToken, openDocument, principal, displayName } = useWorkbench();
  const sender = workParticipant(item.created_by, item.sender_name, principal?.user_id, displayName);
  const initials = sender.split(/\s+/).slice(-2).map(word => Array.from(word)[0]).join('').toUpperCase();
  const [doc, setDoc] = useState<DocumentRecord>();
  const [files, setFiles] = useState<AttachmentRecord[]>([]);
  const [link, setLink] = useState<string>();
  const [error, setError] = useState('');
  const [fileError, setFileError] = useState('');
  const [retry, setRetry] = useState(0);
  const type = metadata.getDocType(item.app, item.doctype);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const path = '/api/docs/' + [item.app, item.doctype, item.document_id].map(encodeURIComponent).join('/');
    setError(''); setFileError('');
    request<DocumentRecord>(path, authToken, signal).then(record => {
      if (signal.aborted) return;
      if (!record?.data || typeof record.data !== 'object') throw new Error('Không đọc được nội dung phiếu.');
      setDoc(record);
      request<AttachmentRecord[]>(path + '/attachments', authToken, signal)
        .then(rows => { if (!signal.aborted) setFiles(rows); })
        .catch(() => { if (!signal.aborted) { setFiles([]); setFileError('Không tải được danh sách tệp.'); } });
      if (item.app === 'erp_core' && item.doctype === 'ExpenseClaim') {
        request<{ linked?: { open_url: string } }>('/api/erp/expense-claims/' + encodeURIComponent(item.document_id) +
          '/gis-reference', authToken, signal)
          .then(view => { if (!signal.aborted) setLink(gisUrl(view.linked?.open_url)); })
          .catch(() => { if (!signal.aborted) setLink(undefined); });
      }
    }).catch(() => {
      if (!signal.aborted) { setDoc(undefined); setError('Không mở được phiếu hoặc bạn không còn quyền đọc.'); }
    });
    return () => controller.abort();
  }, [authToken, item.app, item.doctype, item.document_id, retry]);

  async function download(file: AttachmentRecord) {
    try {
      const blob = await attachment(file, authToken);
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(blob);
      anchor.download = file.filename;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
      setFileError('');
    } catch { setFileError('Không tải được tệp. Hãy thử lại.'); }
  }
  if (error) return <p role="alert">{error} <Button onClick={() => setRetry(value => value + 1)}>Thử lại</Button></p>;
  if (!doc) return <p role="status">Đang tải phiếu…</p>;
  const title = doc.data[type?.title_field || 'title'];
  const amount = String(doc.data.amount_vnd ?? '');
  const department = doc.data.department;
  return <article className="wh-detail">
    <header><Tag color={doc.status === 'submitted' ? 'green' : doc.status === 'cancelled' ? 'gray' : 'orange'}>
      {workStatus({ ...item, status: doc.status, workflow_state: doc.workflow_state || null })}
    </Tag>{doc.doc_no}</header>
    <h1>{typeof title === 'string' && title.trim() || item.body || type?.label || item.doctype}</h1>
    {/^-?\d+$/.test(amount) && <strong className="wh-money">{formatMoney(amount,'VND')} ₫</strong>}
    <Evidence files={files} token={authToken} />
    <dl>
      <div><dt>Người gửi</dt><dd><span className="wb-avatar" aria-hidden="true">{item.created_by === principal?.user_id
        ? <AccountPhoto>{initials}</AccountPhoto> : initials}</span>{sender}</dd></div>
      {item.assignee_user_id && item.created_by !== item.assignee_user_id && item.created_by === principal?.user_id &&
        <div><dt>Người nhận</dt><dd>{workParticipant(item.assignee_user_id, item.assignee_name)}</dd></div>}
      {typeof department === 'string' && <div><dt>Phòng ban</dt><dd>{department}</dd></div>}
      <div><dt>Ngày gửi</dt><dd>{new Date(item.created_at).toLocaleDateString('vi-VN')}</dd></div>
      {item.due_date && <div><dt>Hạn xử lý</dt><dd>{item.due_date.split('-').reverse().join('/')}</dd></div>}
    </dl>
    {files.map(file => <button type="button" className="wh-file" key={file.id} onClick={() => void download(file)}>
      <IconFile /> <span>{file.filename}</span><IconDownload />
    </button>)}
    {fileError && <p role="alert">{fileError}</p>}
    {type && <Button type="primary" long onClick={() => openDocument?.(item.app, item.doctype, item.document_id)}>Mở phiếu <IconArrowRight /></Button>}
    {link && <a href={link} target="_blank" rel="noopener noreferrer">Xem trên GIS <IconLaunch /></a>}
  </article>;
}
