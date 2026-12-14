import {IconFolder as PortalFolder} from '@arco-design/web-react/icon';
import React, { useCallback, useEffect, useState, useId } from 'react';
import { useIdentity } from './identity/IdentityContext';
import { normalizeSearchText } from './registries';
import { followStoreLink } from './identity/navigation';
import type { FieldMetadata, RegisteredDocType, DocumentRecord } from './types';
import { conditionsMatch, fieldInputValue } from './fieldValues';
import './website.css';
import './site-studio.css';
import {
  IconPublic, IconClose, IconDesktop, IconMobile, IconEdit, IconEye, IconFile, IconLink,
  IconList, IconMenu, IconPalette, IconPlus, IconLayout, IconUserGroup, IconBook, IconLaunch,
} from '@arco-design/web-react/icon';

import { request, useResource, contentUrl, type Block, type ContentKind, type Payload, type SiteContent, type PublicContent } from './websiteContent';
import { SiteFrame, CmsBlog, CmsFields, BlockEditor } from './WebsiteCms';
import { RoleWorkspaceEditor } from './RoleWorkspaceEditor';
interface FormSchema { title: string; description: string; fields: FieldMetadata[]; allow_anonymous: boolean }

function Feedback({ error, loading }: { error?: string; loading?: boolean }) {
  return <>{loading && <p role="status">Đang tải…</p>}{error && <div className="ovf-site-error" role="alert">{error}</div>}</>;
}

export function PublicPage({ tenant, slug }: { tenant: string; slug: string }) {
  const resource = useResource<PublicContent>(`/api/public/${encodeURIComponent(tenant)}/pages/${encodeURIComponent(slug)}`);
  useEffect(() => { if (resource.data?.payload.title) document.title = resource.data.payload.title; }, [resource.data]);
  return <SiteFrame tenant={tenant}><article className="ovf-site-public"><Feedback {...resource} />{resource.data && <>
    <h1 tabIndex={-1}>{resource.data.payload.title}</h1>
    {resource.data.payload.description && <p className="ovf-site-lead">{resource.data.payload.description}</p>}
    <PageBlocks blocks={resource.data.payload.blocks || []} tenant={tenant} />
  </>}</article></SiteFrame>;
}
export function PublicBlog({ tenant, slug }: { tenant: string; slug?: string }) {
  return <CmsBlog tenant={tenant} slug={slug} renderBlocks={blocks => <PageBlocks blocks={blocks} tenant={tenant} />} />;
}
function PageBlocks({ blocks, tenant, preview = false }: { blocks: Block[]; tenant: string; preview?: boolean }) {
  return <>{blocks.map((block, index) => <React.Fragment key={index}>
    {block.type === 'heading' && <h2>{block.text}</h2>}
    {block.type === 'paragraph' && <p className="ovf-site-paragraph">{block.text}</p>}
    {block.type === 'image' && <figure><img src={contentUrl(block.url)} alt={block.alt || ''} loading="lazy" /></figure>}
    {block.type === 'link' && <p><a href={contentUrl(block.url)} className="ovf-entry-button" rel="noopener noreferrer">{block.label || block.url}</a></p>}
    {block.type === 'form' && (preview ? <p>Biểu mẫu: {block.slug}</p> : <PublicWebForm tenant={tenant} slug={block.slug || ''} embedded />)}
    {block.type === 'hero' && <section className="ovf-site-hero"><div><h2>{block.heading}</h2><p>{block.text}</p>{contentUrl(block.action_url) && <a className="ovf-entry-button" href={contentUrl(block.action_url)}>{block.action_label}</a>}</div>{contentUrl(block.image_url) && <img src={contentUrl(block.image_url)} alt="" loading="lazy" />}</section>}
    {block.type === 'section' && <section className={'ovf-site-columns tone-' + block.tone + ' spacing-' + block.spacing} style={{ gridTemplateColumns: 'repeat(' + (block.columns?.length || 1) + ', minmax(0, 1fr))' }}>{block.columns?.map((column, i) => <div key={i}><PageBlocks blocks={column} tenant={tenant} preview={preview} /></div>)}</section>}
    {block.type === 'quote' && <blockquote><p>{block.text}</p>{block.attribution && <cite>{block.attribution}</cite>}</blockquote>}
    {block.type === 'divider' && <hr />}
    {block.type === 'spacer' && <div aria-hidden="true" className={'ovf-site-spacer size-' + block.size} />}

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
function FormControl({ field, value, setValue, readOnly }: { field: FieldMetadata; value: unknown; setValue: (value: unknown) => void; readOnly: boolean }) {
  const kind = field.field_type as string;
  const id = useId();
  if (kind === 'boolean') return <label className="ovf-site-check"><input id={id} type="checkbox" checked={Boolean(value)} disabled={readOnly} onChange={(event) => setValue(event.target.checked)} />{field.label}</label>;
  const text = kind === 'datetime' ? fieldInputValue(field, value) : value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return <label className="ovf-site-field" htmlFor={id}><span>{field.label}{field.required ? ' *' : ''}</span>
    {['textarea', 'rich_text', 'json', 'geolocation'].includes(kind)
      ? <textarea id={id} rows={kind === 'rich_text' ? 6 : 3} value={text} required={field.required && !readOnly} readOnly={readOnly} onChange={(event) => setValue(event.target.value)} />
      : kind === 'select' ? <select id={id} value={text} required={field.required && !readOnly} disabled={readOnly} onChange={(event) => setValue(event.target.value)}><option value="">Chọn…</option>{field.options?.map((option) => <option key={option} value={option}>{option}</option>)}</select>
        : <input id={id} type={kind === 'datetime' ? 'datetime-local' : kind === 'phone' ? 'tel' : ['email', 'url', 'date', 'time', 'color'].includes(kind) ? kind : 'text'} step={kind === 'datetime' ? '0.001' : undefined} inputMode={['integer', 'decimal'].includes(kind) ? 'decimal' : undefined} value={text} required={field.required && !readOnly} readOnly={readOnly} onChange={(event) => setValue(event.target.value)} />}
    {field.description && <small>{field.description}</small>}
  </label>;
}

export function PublicWebForm({ tenant, slug, embedded = false }: { tenant: string; slug: string; embedded?: boolean }) {
  const identity = useIdentity();
  const formPath = `/forms/${encodeURIComponent(tenant)}/${encodeURIComponent(slug)}`;
  const path = `/api/public/${encodeURIComponent(tenant)}/forms/${encodeURIComponent(slug)}`;
  const token = identity.status === 'authenticated' ? identity.token : '';
  const resource = useResource<FormSchema>(path, token);
  const loginRequired = identity.status === 'anonymous' && resource.errorStatus === 401;
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [error, setError] = useState(''); const [result, setResult] = useState(''); const [saving, setSaving] = useState(false);
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID());
  const [website, setWebsite] = useState('');
  const fields = resource.data?.fields ?? [];
  const typed: Record<string, unknown> = {};
  for (const field of fields) {
    try { typed[field.name] = formValue(field, values[field.name]); }
    catch { typed[field.name] = undefined; }
  }
  const visible = fields.filter(field => !field.visible_when?.length || conditionsMatch(field.visible_when, typed, fields));
  const isReadOnly = (field: FieldMetadata) => conditionsMatch(field.read_only_when, typed, fields);
  useEffect(() => {
    setValues(Object.fromEntries(resource.data?.fields.filter((f) => f.default !== undefined).map((f) => [f.name, f.default]) || []));
    setSubmissionId(crypto.randomUUID()); setResult(''); setError('');
  }, [resource.data]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (!resource.data) return;
    setSaving(true); setError('');
    try {
      const data: Record<string, unknown> = {};
      for (const field of visible) {
        if (isReadOnly(field)) continue;
        const value = formValue(field, values[field.name]);
        if (value !== undefined) data[field.name] = value;
      }
      const response = await request<{ message: string }>(path, token, { method: 'POST', body: JSON.stringify({ submission_id: submissionId, data, website }) });
      setResult(response.message);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setSaving(false); }
  };
  return <section className={embedded ? 'ovf-site-form' : 'ovf-site-public ovf-site-form'}>
    {loginRequired
      ? <a className="ovf-entry-button" href={'/login?next=' + encodeURIComponent(formPath)}>Đăng nhập để điền biểu mẫu</a>
      : <Feedback error={resource.error || error} loading={resource.loading} />}
    {resource.data && <>
    {embedded ? <h2>{resource.data.title}</h2> : <h1 tabIndex={-1}>{resource.data.title}</h1>}
    <p>{resource.data.description}</p>{result ? <div className="ovf-site-success" role="status">{result}</div> : <form onSubmit={(event) => void submit(event)}>
      <div className="ovf-site-honeypot" aria-hidden="true"><label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} /></label></div>
      <div className="ovf-site-form-grid">{visible.map((field) => <FormControl key={field.name}
        field={{ ...field, required: field.required || conditionsMatch(field.required_when, typed, fields) }}
        value={isReadOnly(field) ? field.default : values[field.name]} readOnly={isReadOnly(field)}
        setValue={(value) => setValues((old) => ({ ...old, [field.name]: value }))} />)}</div>
      <button type="submit" className="ovf-entry-button" disabled={saving}>{saving ? 'Đang gửi…' : 'Gửi thông tin'}</button>
    </form>}
  </>}</section>;
}

function initialPayload(kind: ContentKind): Payload {
  if (kind === 'theme') return { title: 'Giao diện website', brand_name: 'OpenViet', primary_color: '#136b69', background_color: '#ffffff', text_color: '#172b3a', font: 'sans', max_width: 'normal', logo_url: '', footer_text: '', home_slug: '' };
  if (kind === 'menu') return { title: 'Menu chính', items: [] };
  if (kind === 'blog_post') return { title: 'Bài viết mới', description: '', author: '', published_at: new Date().toISOString(), tags: [], cover_url: '', blocks: [{ type: 'paragraph', text: 'Nội dung bài viết.' }] };
  if (kind === 'page') return { title: 'Trang mới', description: '', blocks: [{ type: 'heading', text: 'Nội dung của bạn' }, { type: 'paragraph', text: 'Giới thiệu sản phẩm hoặc dịch vụ.' }] };
  if (kind === 'external_app') return { title: 'Ứng dụng mới', url: '', description: '', roles: [] };
  if (kind === 'role_workspace') return { title: 'Không gian làm việc mới', description: '', roles: [], shortcuts: [] };
  return { title: kind === 'form' ? 'Biểu mẫu mới' : 'Danh mục cổng khách hàng', description: '', app: '', doctype: '', ...(kind === 'form' ? { fields: [], allow_anonymous: false, fixed_values: {}, success_message: 'Đã tiếp nhận thông tin.' } : {}) };
}
const KIND_LABELS: Record<ContentKind, string> = { page: 'Trang website', form: 'Web Form', portal: 'Cổng khách hàng', external_app: 'Ứng dụng liên kết', role_workspace: 'Không gian theo vai trò', theme: 'Giao diện', menu: 'Menu', blog_post: 'Bài viết' };

const KIND_ICONS = {
  page: IconFile, form: IconList, portal: IconUserGroup, external_app: IconLink,
  role_workspace: IconLayout, theme: IconPalette, menu: IconMenu, blog_post: IconBook,
};

export function WebsiteBuilder() {
  const identity = useIdentity();
  const [phone, setPhone] = useState(false);
  const editor = React.useRef<HTMLElement>(null);
  const [kind, setKind] = useState<ContentKind>('page');
  const resource = useResource<SiteContent[]>(`/api/site-content/${kind}`, identity.token);
  const baseMetadata = useResource<RegisteredDocType[]>('/api/doctypes', identity.token);
  const customMetadata = useResource<RegisteredDocType[]>('/api/custom-doctypes', identity.token);
  const metadata = { data: [...(baseMetadata.data || []), ...(customMetadata.data || [])], error: baseMetadata.error || customMetadata.error };
  const [key, setKey] = useState(''); const [version, setVersion] = useState<number | null>(null);
  const [payload, setPayload] = useState<Payload>(initialPayload('page'));
  const [formFixedJson, setFormFixedJson] = useState('{}');
  const [saving, setSaving] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [preview, setPreview] = useState(false);
  const reset = useCallback((next: ContentKind) => { setKey(['theme', 'menu'].includes(next) ? 'main' : ''); setVersion(null); setPayload(initialPayload(next)); setFormFixedJson('{}'); setError(''); setNotice(''); setPreview(false); }, []);
  useEffect(() => reset(kind), [kind, reset]);
  const visual = kind === 'page' || kind === 'blog_post';
  const focusEditor = () => {
    editor.current?.scrollTo(0, 0);
    editor.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus({preventScroll:true});
  };
  const selected = metadata.data?.find((doc) => doc.app === payload.app && doc.name === payload.doctype);
  const save = async (publish: boolean | null) => {
    setSaving(true); setError(''); setNotice('');
    try {
      let content = payload;
      if (kind === 'form' && publish !== false) {
        let fixed: unknown;
        try { fixed = JSON.parse(formFixedJson); }
        catch { throw new Error('Giá trị cố định cần là JSON hợp lệ.'); }
        if (!fixed || typeof fixed !== 'object' || Array.isArray(fixed)) throw new Error('Giá trị cố định cần là một đối tượng JSON.');
        content = { ...payload, fixed_values: fixed as Record<string, unknown> };
      }
      const result = await request<SiteContent>(`/api/site-content/${kind}/${encodeURIComponent(key)}`, identity.token, { method: 'PUT', body: JSON.stringify({ expected_version: version, payload: content, publish }) });
      if (kind === 'form') setPayload(previous => ({ ...previous, fixed_values: result.payload.fixed_values }));
      setVersion(result.version); resource.refresh(); setNotice(publish === true ? 'Đã xuất bản.' : publish === false ? 'Đã ngừng xuất bản.' : 'Đã lưu bản nháp. Nội dung đã xuất bản được giữ nguyên.');
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setSaving(false); }
  };
  const publicPath = `/` + (kind === 'form' ? 'forms' : kind === 'blog_post' ? 'blog' : 'site') + `/${identity.principal?.tenant_id}/${key}`;
  if (!(identity.principal?.roles.includes('admin') || identity.principal?.capability_roles?.includes('admin'))) return <div className="ovf-site-error" role="alert">Chức năng này dành cho quản trị viên.</div>;
  return <div className="ovf-site-builder ovf-entry-dashboard">
    <header className="site-head">
      <a href="/apps" onClick={followStoreLink} aria-label="Về ứng dụng" title="Về ứng dụng"><IconPublic /></a>
      <h1 tabIndex={-1}>Website & Portal</h1>
      <div className="ovf-site-actions">
        {visual && <button type="button" className="site-view" onClick={() => setPreview(!preview)}>
          {preview ? <IconEdit /> : <IconEye />}{preview ? 'Sửa nội dung' : 'Xem trước'}
        </button>}
        <button className="ovf-entry-button is-secondary" disabled={saving || !key} onClick={() => void save(null)}>Lưu bản nháp</button>
        <button className="ovf-entry-button" disabled={saving || !key} onClick={() => void save(true)}>{saving ? 'Đang lưu…' : 'Xuất bản'}</button>
      </div>
    </header>
    <div className="ovf-site-editor-layout" data-visual={visual} data-preview={visual && preview}>
      <aside>
        <div className="ovf-site-tabs" role="tablist" aria-label="Loại nội dung">
          {(Object.keys(KIND_LABELS) as ContentKind[]).map(item => {
            const Icon = KIND_ICONS[item];
            return <button key={item} role="tab" aria-selected={kind === item} disabled={saving}
              onClick={() => setKind(item)}><Icon aria-hidden="true" />{KIND_LABELS[item]}</button>;
          })}
        </div>
        <div className="site-files">
          <strong>{KIND_LABELS[kind]}</strong>
          <button type="button" disabled={saving} onClick={() => { reset(kind); requestAnimationFrame(focusEditor); }}>
            <IconPlus />Tạo mới
          </button>
        </div>
        <Feedback {...resource} />
        {!resource.loading && !resource.error && !resource.data?.length && <p className="site-none">Chưa có nội dung đã lưu.</p>}
        <ul className="ovf-site-content-list">{resource.data?.map((row) => <li key={row.key}><button disabled={saving} aria-current={version !== null && row.key === key} onClick={() => { setPreview(false); requestAnimationFrame(focusEditor); setKey(row.key); setVersion(row.version); setPayload(row.payload); setFormFixedJson(JSON.stringify(row.payload.fixed_values ?? {}, null, 2)); setError(''); setNotice(''); }}><strong>{row.payload.title}</strong><small>{row.key} · {row.published_version ? 'Đã xuất bản v' + row.published_version : 'Bản nháp'}</small></button></li>)}</ul>
      </aside>
      <section ref={editor} key={kind} className="ovf-site-editor" aria-label="Soạn nội dung">
        <div className="site-editor-title">
          <h2>Thông tin chung</h2>
          {version !== null && <div>
            {(visual || kind === 'form') && <a href={publicPath} target="_blank" rel="noopener noreferrer">Mở trang công khai <IconLaunch /></a>}
            <button type="button" disabled={saving} onClick={() => void save(false)}>Ngừng xuất bản</button>
          </div>}
        </div>
      <div className="ovf-site-form-grid"><label className="ovf-site-field">Đường dẫn / mã<input value={key} disabled={version !== null} placeholder="lien-he" pattern="[a-z0-9][a-z0-9_-]*" onChange={(event) => setKey(event.target.value)} /></label><label className="ovf-site-field">Tiêu đề<input value={payload.title} maxLength={200} onChange={(event) => setPayload({ ...payload, title: event.target.value })} /></label></div>
      {!['theme', 'menu'].includes(kind) && <label className="ovf-site-field">Mô tả<textarea value={payload.description || ''} onChange={(event) => setPayload({ ...payload, description: event.target.value })} /></label>}
      <CmsFields kind={kind} payload={payload} onChange={setPayload} />
      {kind === 'role_workspace' && <>
        <RoleWorkspaceEditor token={identity.token} doctypes={metadata.data} roles={payload.roles ?? []} shortcuts={payload.shortcuts ?? []}
          onRoles={roles => setPayload(current => ({ ...current, roles }))} onShortcuts={shortcuts => setPayload(current => ({ ...current, shortcuts }))} />
        {metadata.error && <Feedback error={metadata.error} />}
      </>}
      {(kind === 'form' || kind === 'portal') && <><label className="ovf-site-field">Loại dữ liệu<select aria-label="Loại dữ liệu" value={payload.app && payload.doctype ? `${payload.app}/${payload.doctype}` : ''} onChange={(event) => { const [app, doctype] = event.target.value.split('/'); setPayload({ ...payload, app, doctype, ...(kind === 'form' ? { fields: [], fixed_values: {} } : {}) }); if (kind === 'form') setFormFixedJson('{}'); }}><option value="">Chọn loại dữ liệu…</option>{metadata.data?.filter((doc) => !doc.is_child).map((doc) => <option key={`${doc.app}/${doc.name}`} value={`${doc.app}/${doc.name}`}>{doc.label} ({doc.app}.{doc.name})</option>)}</select></label>{metadata.error && <Feedback error={metadata.error} />}</>}
      {kind === 'portal' && <p className="ovf-site-help">Khách hàng chỉ xem được các bản ghi theo phân quyền phía máy chủ. Thiết lập quyền “chỉ bản ghi do mình tạo” hoặc điều kiện dữ liệu cho vai trò khách hàng trước khi cấp quyền.</p>}
      {kind === 'form' && <><fieldset><legend>Các trường cần thu thập</legend><div className="ovf-site-check-grid">{selected?.fields.filter((field) => !field.read_only && !['table', 'attach', 'image'].includes(field.field_type)).map((field) => <label key={field.name}><input type="checkbox" checked={payload.fields?.includes(field.name) || false} onChange={(event) => setPayload({ ...payload, fields: event.target.checked ? [...(payload.fields || []), field.name] : payload.fields?.filter((name) => name !== field.name) })} />{field.label}{field.required ? ' *' : ''}</label>)}</div></fieldset>
        <label className="ovf-site-field">Giá trị cố định (JSON)<textarea rows={4} value={formFixedJson} onChange={event => setFormFixedJson(event.target.value)} />
          <small>Dùng tên trường chưa chọn ở phần thu thập. Máy chủ áp dụng khi nhận dữ liệu.</small>
        </label>
        <label className="ovf-site-check"><input type="checkbox" checked={payload.allow_anonymous || false} onChange={(event) => setPayload({ ...payload, allow_anonymous: event.target.checked })} />Cho phép gửi khi chưa đăng nhập</label>
        <p className="ovf-site-help">Gửi biểu mẫu tạo bản nháp. Người gửi chưa đăng nhập không được quyền đọc danh sách dữ liệu.</p>
        <label className="ovf-site-field">Thông báo sau khi gửi<input value={payload.success_message || ''} onChange={(event) => setPayload({ ...payload, success_message: event.target.value })} /></label></>}
      {kind === 'external_app' && <><label className="ovf-site-field">Đường dẫn ứng dụng<input type="url" placeholder="https://gis.example.com" value={payload.url || ''} onChange={(event) => setPayload({ ...payload, url: event.target.value })} /></label><label className="ovf-site-field">Vai trò được thấy ứng dụng (cách nhau bằng dấu phẩy, để trống cho mọi thành viên)<input value={(payload.roles || []).join(', ')} onChange={(event) => setPayload({ ...payload, roles: event.target.value.split(',').map((item) => item.trim()).filter(Boolean) })} /></label><p className="ovf-site-help">Ứng dụng đích xác thực và kiểm quyền riêng. Dùng đường dẫn HTTPS của ứng dụng.</p></>}
      {visual && <>
        <div className="ovf-site-section-heading"><h2>Nội dung trang</h2></div>
        <BlockEditor blocks={payload.blocks || []} onChange={blocks => setPayload({ ...payload, blocks })} />
      </>}
      </section>
      {visual && <section className="site-proof" aria-label="Bản xem trực tiếp" data-phone={phone}>
        <div className="site-proof-head">
          <h2>Bản xem trực tiếp</h2>
          <button type="button" aria-label="Xem trên máy tính" title="Máy tính" aria-pressed={!phone} onClick={() => setPhone(false)}><IconDesktop /></button>
          <button type="button" aria-label="Xem trên điện thoại" title="Điện thoại" aria-pressed={phone} onClick={() => setPhone(true)}><IconMobile /></button>
        </div>
        <div className="site-sheet">
          <div className="site-address"><IconLink />/{key || (kind === 'blog_post' ? 'bai-viet' : 'trang-moi')}</div>
          <div className="ovf-site-public">
            <h1>{payload.title}</h1>
            <PageBlocks blocks={payload.blocks || []} tenant={identity.principal?.tenant_id || ''} preview />
          </div>
        </div>
      </section>}
    </div>
    {(error || notice) && <div className="site-message">
      <Feedback error={error} />{notice && <p className="ovf-site-success" role="status">{notice}</p>}
      <button type="button" aria-label="Đóng phản hồi" onClick={() => { setError(''); setNotice(''); }}><IconClose /></button>
    </div>}
  </div>;
}

export function ExternalApps({query = ''}: {query?: string}) {
  const identity = useIdentity(); const resource = useResource<PublicContent[]>('/api/member-content/external_app', identity.token);
  const items = resource.data?.filter(app => normalizeSearchText(app.payload.title + ' ' + (app.payload.description || '')).includes(query));
  if (!items?.length && !resource.error) return null;
  return <section className="ovf-entry-app-section"><h2>Ứng dụng kết nối</h2><Feedback error={resource.error} loading={resource.loading} />{items?.length ? <div className="ovf-entry-app-grid">{items.map((app) => <a key={app.key} href={contentUrl(app.payload.url)} target="_blank" className="ovf-entry-app-card" rel="noopener noreferrer"><h3>{app.payload.title}</h3><p>{app.payload.description}</p><span>Mở ứng dụng ↗</span></a>)}</div> : !resource.loading && <p>Chưa có ứng dụng bên ngoài được cấp cho tài khoản này.</p>}</section>;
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
  return <section className="ovf-site-portal"><h2><PortalFolder aria-hidden/>Dữ liệu dành cho bạn</h2><Feedback error={collections.error || error} loading={collections.loading} />
    {!collections.loading && !collections.data?.length ? <p>Chưa có danh mục được chia sẻ cho tài khoản của bạn.</p> : <>
      <div className="ovf-site-toolbar"><label>Danh mục<select value={activeKey} onChange={(event) => { setSelected(event.target.value); setOffset(0); }} >{collections.data?.map((item) => <option key={item.key} value={item.key}>{item.payload.title}</option>)}</select></label><label>Tìm dữ liệu<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setOffset(0); }} /></label></div>
      <p>{chosen?.payload.description}</p><Feedback loading={busy} />
      {!busy && <><div className="ovf-site-record-list">{items.map((record) => <button key={record.id} onClick={() => setDetail(record)}><strong>{record.doc_no || record.id}</strong><span>{Object.values(record.data).filter((value) => typeof value === 'string' || typeof value === 'number').slice(0, 3).join(' · ')}</span><small>{record.status}</small></button>)}</div><div className="ovf-site-toolbar"><span>{total} bản ghi</span><button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Trang trước</button><button disabled={offset + items.length >= total} onClick={() => setOffset(offset + 20)}>Trang sau</button></div></>}
      {detail && <section className="ovf-site-detail"><div className="ovf-site-section-heading"><h3>{detail.doc_no || detail.id}</h3><button onClick={() => setDetail(null)}>Đóng</button></div><dl>{Object.entries(detail.data).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value != null && typeof value === 'object' ? <pre>{JSON.stringify(value, null, 2)}</pre> : String(value ?? '')}</dd></div>)}</dl></section>}
    </>}
  </section>;
}

export { MarketplaceExperience as Marketplace } from './MarketplaceExperience';
