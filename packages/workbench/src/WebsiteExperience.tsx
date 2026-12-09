import React, { useCallback, useEffect, useState, useId } from 'react';
import { useIdentity } from './identity/IdentityContext';
import { navigate } from './identity/navigation';
import type { FieldMetadata, RegisteredDocType, DocumentRecord } from './types';
import './website.css';

type ContentKind = 'page' | 'form' | 'portal' | 'external_app';
interface Block { type: 'heading' | 'paragraph' | 'image' | 'link' | 'form'; text?: string; url?: string; alt?: string; label?: string; slug?: string }
interface Payload { title: string; description?: string; blocks?: Block[]; app?: string; doctype?: string; fields?: string[]; allow_anonymous?: boolean; fixed_values?: Record<string, unknown>; success_message?: string; url?: string; roles?: string[] }
interface SiteContent { kind: string; key: string; version: number; payload: Payload; published_payload: Payload | null; published_version: number | null }
interface PublicContent { kind: string; key: string; version: number; payload: Payload }
interface FormSchema { title: string; description: string; fields: FieldMetadata[]; allow_anonymous: boolean }

async function request<T>(path: string, token = '', init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', 'Bearer ' + token);
  if (init.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  const data = await response.json().catch(() => ({})) as { message?: string; errors?: { field?: string; message: string }[] };
  if (!response.ok) throw new Error(data.errors?.map((e) => `${e.field || ''}: ${e.message}`).join('\n') || data.message || (response.status === 404 ? 'Nội dung chưa được xuất bản hoặc không tồn tại.' : 'Không thể thực hiện yêu cầu.'));
  return data as T;
}

function useResource<T>(path: string, token = '') {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setData(null); setError('');
    void request<T>(path, token, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setData(value); })
      .catch((err) => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, token, revision]);
  return { data, error, loading, refresh: () => setRevision((value) => value + 1) };
}
function Feedback({ error, loading }: { error?: string; loading?: boolean }) {
  return <>{loading && <p role="status">Đang tải…</p>}{error && <div className="ovf-site-error" role="alert">{error}</div>}</>;
}

export function PublicPage({ tenant, slug }: { tenant: string; slug: string }) {
  const resource = useResource<PublicContent>(`/api/public/${encodeURIComponent(tenant)}/pages/${encodeURIComponent(slug)}`);
  useEffect(() => { if (resource.data?.payload.title) document.title = resource.data.payload.title; }, [resource.data]);
  return <article className="ovf-site-public"><Feedback {...resource} />{resource.data && <>
    <h1 tabIndex={-1}>{resource.data.payload.title}</h1>
    {resource.data.payload.description && <p className="ovf-site-lead">{resource.data.payload.description}</p>}
    <PageBlocks blocks={resource.data.payload.blocks || []} tenant={tenant} />
  </>}</article>;
}
function contentUrl(raw?: string): string | undefined {
  if (!raw || /[\\\u0000-\u001f]/.test(raw)) return undefined;
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  try { const url = new URL(raw); return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : undefined; } catch { return undefined; }
}
function PageBlocks({ blocks, tenant, preview = false }: { blocks: Block[]; tenant: string; preview?: boolean }) {
  return <>{blocks.map((block, index) => <React.Fragment key={index}>
    {block.type === 'heading' && <h2>{block.text}</h2>}
    {block.type === 'paragraph' && <p className="ovf-site-paragraph">{block.text}</p>}
    {block.type === 'image' && <figure><img src={contentUrl(block.url)} alt={block.alt || ''} loading="lazy" /></figure>}
    {block.type === 'link' && <p><a href={contentUrl(block.url)} className="ovf-entry-button" rel="noopener noreferrer">{block.label || block.url}</a></p>}
    {block.type === 'form' && (preview ? <p>Biểu mẫu: {block.slug}</p> : <PublicWebForm tenant={tenant} slug={block.slug || ''} embedded />)}
  </React.Fragment>)}</>;
}

function formValue(field: FieldMetadata, raw: unknown): unknown {
  if (field.field_type === 'boolean') return Boolean(raw);
  if (raw == null || raw === '') return undefined;
  const kind = field.field_type as string;
  if (kind === 'integer') {
    const value = Number(raw); if (!Number.isSafeInteger(value)) throw new Error(field.label + ': số nguyên vượt giới hạn an toàn của trình duyệt.');
    return value;
  }
  if (kind === 'json' || kind === 'geolocation') {
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw new Error(field.label + ': JSON chưa hợp lệ.'); }
  }
  if (kind === 'datetime') { const date = new Date(String(raw)); if (Number.isNaN(date.getTime())) throw new Error(field.label + ': ngày giờ chưa hợp lệ.'); return date.toISOString(); }
  return String(raw);
}
function FormControl({ field, value, setValue }: { field: FieldMetadata; value: unknown; setValue: (value: unknown) => void }) {
  const kind = field.field_type as string;
  const id = useId();
  if (kind === 'boolean') return <label className="ovf-site-check"><input id={id} type="checkbox" checked={Boolean(value)} onChange={(event) => setValue(event.target.checked)} />{field.label}</label>;
  const text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return <label className="ovf-site-field" htmlFor={id}><span>{field.label}{field.required ? ' *' : ''}</span>
    {['textarea', 'rich_text', 'json', 'geolocation'].includes(kind)
      ? <textarea id={id} rows={kind === 'rich_text' ? 6 : 3} value={text} required={field.required} onChange={(event) => setValue(event.target.value)} />
      : kind === 'select' ? <select id={id} value={text} required={field.required} onChange={(event) => setValue(event.target.value)}><option value="">Chọn…</option>{field.options?.map((option) => <option key={option} value={option}>{option}</option>)}</select>
        : <input id={id} type={kind === 'datetime' ? 'datetime-local' : kind === 'phone' ? 'tel' : ['email', 'url', 'date', 'time', 'color'].includes(kind) ? kind : 'text'} inputMode={['integer', 'decimal'].includes(kind) ? 'decimal' : undefined} value={text} required={field.required} onChange={(event) => setValue(event.target.value)} />}
    {field.description && <small>{field.description}</small>}
  </label>;
}

export function PublicWebForm({ tenant, slug, embedded = false }: { tenant: string; slug: string; embedded?: boolean }) {
  const identity = useIdentity();
  const path = `/api/public/${encodeURIComponent(tenant)}/forms/${encodeURIComponent(slug)}`;
  const token = identity.status === 'authenticated' ? identity.token : '';
  const resource = useResource<FormSchema>(path, token);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [error, setError] = useState(''); const [result, setResult] = useState(''); const [saving, setSaving] = useState(false);
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID());
  const [website, setWebsite] = useState('');
  useEffect(() => {
    setValues(Object.fromEntries(resource.data?.fields.filter((f) => f.default !== undefined).map((f) => [f.name, f.default]) || []));
    setSubmissionId(crypto.randomUUID()); setResult(''); setError('');
  }, [resource.data]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (!resource.data) return;
    setSaving(true); setError('');
    try {
      const data: Record<string, unknown> = {};
      for (const field of resource.data.fields) { const value = formValue(field, values[field.name]); if (value !== undefined) data[field.name] = value; }
      const response = await request<{ message: string }>(path, token, { method: 'POST', body: JSON.stringify({ submission_id: submissionId, data, website }) });
      setResult(response.message);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setSaving(false); }
  };
  return <section className={embedded ? 'ovf-site-form' : 'ovf-site-public ovf-site-form'}><Feedback error={resource.error || error} loading={resource.loading} />{resource.data && <>
    {embedded ? <h2>{resource.data.title}</h2> : <h1 tabIndex={-1}>{resource.data.title}</h1>}
    <p>{resource.data.description}</p>{result ? <div className="ovf-site-success" role="status">{result}</div> : <form onSubmit={(event) => void submit(event)}>
      <div className="ovf-site-honeypot" aria-hidden="true"><label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} /></label></div>
      <div className="ovf-site-form-grid">{resource.data.fields.map((field) => <FormControl key={field.name} field={field} value={values[field.name]} setValue={(value) => { setValues((old) => ({ ...old, [field.name]: value })); }} />)}</div>
      <button type="submit" className="ovf-entry-button" disabled={saving}>{saving ? 'Đang gửi…' : 'Gửi thông tin'}</button>
    </form>}
  </>}</section>;
}

function initialPayload(kind: ContentKind): Payload {
  if (kind === 'page') return { title: 'Trang mới', description: '', blocks: [{ type: 'heading', text: 'Nội dung của bạn' }, { type: 'paragraph', text: 'Giới thiệu sản phẩm hoặc dịch vụ.' }] };
  if (kind === 'external_app') return { title: 'Ứng dụng mới', url: '', description: '', roles: [] };
  return { title: kind === 'form' ? 'Biểu mẫu mới' : 'Danh mục cổng khách hàng', description: '', app: '', doctype: '', ...(kind === 'form' ? { fields: [], allow_anonymous: false, fixed_values: {}, success_message: 'Đã tiếp nhận thông tin.' } : {}) };
}
const KIND_LABELS: Record<ContentKind, string> = { page: 'Trang website', form: 'Web Form', portal: 'Cổng khách hàng', external_app: 'Ứng dụng liên kết' };

export function WebsiteBuilder() {
  const identity = useIdentity();
  const [kind, setKind] = useState<ContentKind>('page');
  const resource = useResource<SiteContent[]>(`/api/site-content/${kind}`, identity.token);
  const baseMetadata = useResource<RegisteredDocType[]>('/api/doctypes', identity.token);
  const customMetadata = useResource<RegisteredDocType[]>('/api/custom-doctypes', identity.token);
  const metadata = { data: [...(baseMetadata.data || []), ...(customMetadata.data || [])], error: baseMetadata.error || customMetadata.error };
  const [key, setKey] = useState(''); const [version, setVersion] = useState<number | null>(null);
  const [payload, setPayload] = useState<Payload>(initialPayload('page'));
  const [saving, setSaving] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [preview, setPreview] = useState(false);
  const reset = useCallback((next: ContentKind) => { setKey(''); setVersion(null); setPayload(initialPayload(next)); setError(''); setNotice(''); setPreview(false); }, []);
  useEffect(() => reset(kind), [kind, reset]);
  const selected = metadata.data?.find((doc) => doc.app === payload.app && doc.name === payload.doctype);
  const save = async (publish: boolean | null) => {
    setSaving(true); setError(''); setNotice('');
    try {
      const result = await request<SiteContent>(`/api/site-content/${kind}/${encodeURIComponent(key)}`, identity.token, { method: 'PUT', body: JSON.stringify({ expected_version: version, payload, publish }) });
      setVersion(result.version); resource.refresh(); setNotice(publish === true ? 'Đã xuất bản.' : publish === false ? 'Đã ngừng xuất bản.' : 'Đã lưu bản nháp. Nội dung đã xuất bản được giữ nguyên.');
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setSaving(false); }
  };
  const updateBlock = (index: number, changes: Partial<Block>) => setPayload((old) => ({ ...old, blocks: old.blocks?.map((block, i) => i === index ? changes.type ? { type: changes.type } : { ...block, ...changes } : block) }));
  const moveBlock = (index: number, direction: number) => setPayload((old) => { const blocks = [...(old.blocks || [])]; const target = index + direction; if (target < 0 || target >= blocks.length) return old; [blocks[index], blocks[target]] = [blocks[target], blocks[index]]; return { ...old, blocks }; });
  const publicPath = `/` + (kind === 'form' ? 'forms' : 'site') + `/${identity.principal?.tenant_id}/${key}`;
  if (!(identity.principal?.roles.includes('admin') || identity.principal?.capability_roles?.includes('admin'))) return <div className="ovf-site-error" role="alert">Chức năng này dành cho quản trị viên.</div>;
  return <div className="ovf-site-builder ovf-entry-dashboard">
    <header className="ovf-entry-page-heading"><div><p className="ovf-entry-eyebrow">XUẤT BẢN VÀ TRẢI NGHIỆM KHÁCH HÀNG</p><h1 tabIndex={-1}>Website & Portal</h1><p>Soạn nội dung, kiểm tra bản nháp và xuất bản khi đã sẵn sàng.</p></div><a className="ovf-entry-button is-secondary" href="/apps" onClick={(event) => { event.preventDefault(); navigate('/apps'); }}>Về ứng dụng</a></header>
    <div className="ovf-site-tabs" role="tablist" aria-label="Loại nội dung">{(Object.keys(KIND_LABELS) as ContentKind[]).map((item) => <button key={item} role="tab" aria-selected={kind === item} className={kind === item ? 'is-selected' : ''} onClick={() => setKind(item)}>{KIND_LABELS[item]}</button>)}</div>
    <div className="ovf-site-editor-layout"><aside><button className="ovf-entry-button" onClick={() => reset(kind)}>Tạo mới</button><Feedback {...resource} />
      <ul className="ovf-site-content-list">{resource.data?.map((row) => <li key={row.key}><button className={row.key === key ? 'is-selected' : ''} onClick={() => { setKey(row.key); setVersion(row.version); setPayload(row.payload); setError(''); setNotice(''); }}><strong>{row.payload.title}</strong><small>{row.key} · {row.published_version ? 'Đã xuất bản v' + row.published_version : 'Bản nháp'}</small></button></li>)}</ul>
    </aside><section className="ovf-site-editor"><Feedback error={error} />{notice && <p className="ovf-site-success" role="status">{notice}</p>}
      <div className="ovf-site-form-grid"><label className="ovf-site-field">Đường dẫn / mã<input value={key} disabled={version !== null} placeholder="lien-he" pattern="[a-z0-9][a-z0-9_-]*" onChange={(event) => setKey(event.target.value)} /></label><label className="ovf-site-field">Tiêu đề<input value={payload.title} maxLength={200} onChange={(event) => setPayload({ ...payload, title: event.target.value })} /></label></div>
      <label className="ovf-site-field">Mô tả<textarea value={payload.description || ''} onChange={(event) => setPayload({ ...payload, description: event.target.value })} /></label>
      {(kind === 'form' || kind === 'portal') && <><label className="ovf-site-field">Loại dữ liệu<select aria-label="Loại dữ liệu" value={payload.app && payload.doctype ? `${payload.app}/${payload.doctype}` : ''} onChange={(event) => { const [app, doctype] = event.target.value.split('/'); setPayload({ ...payload, app, doctype, ...(kind === 'form' ? { fields: [], fixed_values: {} } : {}) }); }}><option value="">Chọn loại dữ liệu…</option>{metadata.data?.filter((doc) => !doc.is_child).map((doc) => <option key={`${doc.app}/${doc.name}`} value={`${doc.app}/${doc.name}`}>{doc.label} ({doc.app}.{doc.name})</option>)}</select></label>{metadata.error && <Feedback error={metadata.error} />}</>}
      {kind === 'portal' && <p className="ovf-site-help">Khách hàng chỉ xem được các bản ghi theo phân quyền phía máy chủ. Thiết lập quyền “chỉ bản ghi do mình tạo” hoặc điều kiện dữ liệu cho vai trò khách hàng trước khi cấp quyền.</p>}
      {kind === 'form' && <><fieldset><legend>Các trường cần thu thập</legend><div className="ovf-site-check-grid">{selected?.fields.filter((field) => !field.read_only && !['table', 'attach', 'image'].includes(field.field_type)).map((field) => <label key={field.name}><input type="checkbox" checked={payload.fields?.includes(field.name) || false} onChange={(event) => setPayload({ ...payload, fields: event.target.checked ? [...(payload.fields || []), field.name] : payload.fields?.filter((name) => name !== field.name) })} />{field.label}{field.required ? ' *' : ''}</label>)}</div></fieldset>
        <label className="ovf-site-check"><input type="checkbox" checked={payload.allow_anonymous || false} onChange={(event) => setPayload({ ...payload, allow_anonymous: event.target.checked })} />Cho phép gửi khi chưa đăng nhập</label>
        <p className="ovf-site-help">Gửi biểu mẫu tạo bản nháp. Người gửi chưa đăng nhập không được quyền đọc danh sách dữ liệu.</p>
        <label className="ovf-site-field">Thông báo sau khi gửi<input value={payload.success_message || ''} onChange={(event) => setPayload({ ...payload, success_message: event.target.value })} /></label></>}
      {kind === 'external_app' && <><label className="ovf-site-field">Đường dẫn ứng dụng<input type="url" placeholder="https://gis.example.com" value={payload.url || ''} onChange={(event) => setPayload({ ...payload, url: event.target.value })} /></label><label className="ovf-site-field">Vai trò được thấy ứng dụng (cách nhau bằng dấu phẩy, để trống cho mọi thành viên)<input value={(payload.roles || []).join(', ')} onChange={(event) => setPayload({ ...payload, roles: event.target.value.split(',').map((item) => item.trim()).filter(Boolean) })} /></label><p className="ovf-site-help">Ứng dụng đích xác thực SSO và kiểm tra quyền riêng. Token đăng nhập không được đưa vào đường dẫn.</p></>}
      {kind === 'page' && <><div className="ovf-site-section-heading"><h2>Nội dung trang</h2><button type="button" onClick={() => setPreview(!preview)}>{preview ? 'Sửa nội dung' : 'Xem trước'}</button></div>{preview ? <div className="ovf-site-public ovf-site-preview"><h1>{payload.title}</h1><PageBlocks blocks={payload.blocks || []} tenant={identity.principal?.tenant_id || ''} preview /></div> : <>
        {payload.blocks?.map((block, index) => <fieldset key={index} className="ovf-site-block-editor"><legend>Khối {index + 1}</legend><div className="ovf-site-block-toolbar"><select aria-label={`Loại khối ${index + 1}`} value={block.type} onChange={(event) => updateBlock(index, { type: event.target.value as Block['type'] })}><option value="heading">Tiêu đề</option><option value="paragraph">Đoạn văn</option><option value="image">Hình ảnh</option><option value="link">Nút liên kết</option><option value="form">Nhúng Web Form</option></select><button onClick={() => moveBlock(index, -1)} disabled={index === 0} aria-label="Đưa lên">↑</button><button onClick={() => moveBlock(index, 1)} disabled={index + 1 === payload.blocks?.length} aria-label="Đưa xuống">↓</button><button onClick={() => setPayload({ ...payload, blocks: payload.blocks?.filter((_, i) => i !== index) })}>Xóa khối</button></div>
          {['heading', 'paragraph'].includes(block.type) && <textarea aria-label={`Nội dung khối ${index + 1}`} rows={block.type === 'paragraph' ? 5 : 2} value={block.text || ''} onChange={(event) => updateBlock(index, { text: event.target.value })} />}
          {['image', 'link'].includes(block.type) && <><label className="ovf-site-field">URL<input value={block.url || ''} onChange={(event) => updateBlock(index, { url: event.target.value })} /></label><label className="ovf-site-field">{block.type === 'image' ? 'Mô tả ảnh' : 'Nhãn nút'}<input value={block.type === 'image' ? block.alt || '' : block.label || ''} onChange={(event) => updateBlock(index, block.type === 'image' ? { alt: event.target.value } : { label: event.target.value })} /></label></>}
          {block.type === 'form' && <label className="ovf-site-field">Mã Web Form đã xuất bản<input value={block.slug || ''} onChange={(event) => updateBlock(index, { slug: event.target.value })} /></label>}
        </fieldset>)}<button onClick={() => setPayload({ ...payload, blocks: [...(payload.blocks || []), { type: 'paragraph', text: '' }] })}>Thêm khối</button>
      </>}</>}
      <div className="ovf-site-actions"><button className="ovf-entry-button is-secondary" disabled={saving || !key} onClick={() => void save(null)}>Lưu bản nháp</button><button className="ovf-entry-button" disabled={saving || !key} onClick={() => void save(true)}>{saving ? 'Đang lưu…' : 'Xuất bản'}</button>{version !== null && <button disabled={saving} onClick={() => void save(false)}>Ngừng xuất bản</button>}{(kind === 'page' || kind === 'form') && version !== null && <a href={publicPath} target="_blank" rel="noopener noreferrer">Mở trang công khai ↗</a>}</div>
    </section></div>
  </div>;
}

export function ExternalApps() {
  const identity = useIdentity(); const resource = useResource<PublicContent[]>('/api/member-content/external_app', identity.token);
  return <section className="ovf-entry-app-section"><h2>Ứng dụng kết nối</h2><Feedback error={resource.error} loading={resource.loading} />{resource.data?.length ? <div className="ovf-entry-app-grid">{resource.data.map((app) => <a key={app.key} href={contentUrl(app.payload.url)} className="ovf-entry-app-card" rel="noopener noreferrer"><h3>{app.payload.title}</h3><p>{app.payload.description}</p><span>Mở ứng dụng ↗</span></a>)}</div> : !resource.loading && <p>Chưa có ứng dụng bên ngoài được cấp cho tài khoản này.</p>}</section>;
}

export function PortalDocuments() {
  const identity = useIdentity(); const collections = useResource<PublicContent[]>('/api/member-content/portal', identity.token);
  const [selected, setSelected] = useState(''); const [offset, setOffset] = useState(0); const [query, setQuery] = useState('');
  const [items, setItems] = useState<DocumentRecord[]>([]); const [total, setTotal] = useState(0); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [detail, setDetail] = useState<DocumentRecord | null>(null);
  // Derive the initial selection synchronously so a delayed default effect cannot
  // overwrite a user's first choice while collections are loading.
  const activeKey = collections.data?.some((item) => item.key === selected) ? selected : collections.data?.[0]?.key || '';
  const chosen = collections.data?.find((item) => item.key === activeKey);
  useEffect(() => {
    if (!chosen) return; const controller = new AbortController(); setBusy(true); setError(''); setDetail(null); setItems([]); setTotal(0);
    const timer = window.setTimeout(() => void request<{ items: DocumentRecord[]; total: number }>(`/api/docs/${encodeURIComponent(chosen.payload.app || '')}/${encodeURIComponent(chosen.payload.doctype || '')}?${new URLSearchParams({ limit: '20', offset: String(offset), q: query })}`, identity.token, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) { setItems(data.items); setTotal(data.total); } }).catch((err) => { if (!controller.signal.aborted) setError(String(err.message)); }).finally(() => { if (!controller.signal.aborted) setBusy(false); }), 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [chosen, identity.token, offset, query]);
  return <section className="ovf-site-portal"><h2>Dữ liệu dành cho bạn</h2><Feedback error={collections.error || error} loading={collections.loading} />
    {!collections.loading && !collections.data?.length ? <p>Chưa có danh mục được chia sẻ cho tài khoản của bạn.</p> : <>
      <div className="ovf-site-toolbar"><label>Danh mục<select value={activeKey} onChange={(event) => { setSelected(event.target.value); setOffset(0); }} >{collections.data?.map((item) => <option key={item.key} value={item.key}>{item.payload.title}</option>)}</select></label><label>Tìm dữ liệu<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setOffset(0); }} /></label></div>
      <p>{chosen?.payload.description}</p><Feedback loading={busy} />
      {!busy && <><div className="ovf-site-record-list">{items.map((record) => <button key={record.id} onClick={() => setDetail(record)}><strong>{record.doc_no || record.id}</strong><span>{Object.values(record.data).filter((value) => typeof value === 'string' || typeof value === 'number').slice(0, 3).join(' · ')}</span><small>{record.status}</small></button>)}</div><div className="ovf-site-toolbar"><span>{total} bản ghi</span><button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Trang trước</button><button disabled={offset + items.length >= total} onClick={() => setOffset(offset + 20)}>Trang sau</button></div></>}
      {detail && <section className="ovf-site-detail"><div className="ovf-site-section-heading"><h3>{detail.doc_no || detail.id}</h3><button onClick={() => setDetail(null)}>Đóng</button></div><dl>{Object.entries(detail.data).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value != null && typeof value === 'object' ? <pre>{JSON.stringify(value, null, 2)}</pre> : String(value ?? '')}</dd></div>)}</dl></section>}
    </>}
  </section>;
}

interface CatalogApp { app_id: string; name: string; available_version: string | number; installed_version?: string | null; enabled: boolean; description?: string; installed?: boolean }
export function Marketplace() {
  const identity = useIdentity(); const resource = useResource<CatalogApp[]>('/api/admin/apps', identity.token);
  const [error, setError] = useState(''); const [pending, setPending] = useState('');
  const install = async (app: CatalogApp, enabled: boolean) => {
    setPending(app.app_id); setError('');
    try { await request('/api/admin/apps', identity.token, { method: 'POST', body: JSON.stringify({ app_id: app.app_id, enabled, settings: {} }) }); resource.refresh(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setPending(''); }
  };
  return <div className="ovf-entry-dashboard"><header className="ovf-entry-page-heading"><div><p className="ovf-entry-eyebrow">DANH MỤC ỨNG DỤNG</p><h1 tabIndex={-1}>Quản lý ứng dụng</h1><p>Ứng dụng đã được đăng ký trên máy chủ của tổ chức.</p></div><a href="/website" className="ovf-entry-button is-secondary" onClick={(event) => { event.preventDefault(); navigate('/website'); }}>Kết nối ứng dụng khác</a></header><Feedback error={resource.error || error} loading={resource.loading} /><div className="ovf-entry-app-grid">{resource.data?.map((app) => <article className="ovf-entry-app-card" key={app.app_id}><h2>{app.name}</h2><p>{app.description}</p><p>Phiên bản khả dụng: {app.available_version}</p><p>{app.installed_version ? `Đã cài: ${app.installed_version}${app.enabled ? ' · Đang bật' : ' · Đã tắt'}` : app.enabled ? 'Được cung cấp mặc định' : 'Chưa cài cho tổ chức'}</p><div className="ovf-site-actions"><button className="ovf-entry-button" disabled={Boolean(pending)} onClick={() => void install(app, true)}>{pending === app.app_id ? 'Đang cập nhật…' : app.installed_version ? 'Bật / cập nhật' : 'Cài ứng dụng'}</button>{app.installed_version && <button disabled={Boolean(pending)} onClick={() => void install(app, false)}>Tắt</button>}</div></article>)}</div></div>;
}
