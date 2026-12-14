import { AccountPhoto } from './identity/AccountPhoto';
import React, { useEffect, useState } from 'react';
import { IconPlus, IconRefresh } from '@arco-design/web-react/icon';
import { useIdentity } from './identity/IdentityContext';
import { DISPLAY_NAME_LIMIT, validNameLength, organizationRequest, type OrganizationInvitation } from './identity/organizations';
import { OrganizationDialog, useOrganizations } from './OrganizationExperience';
import { BASE_ROLES, type RoleDefinition } from './roles';
import type { TenantUserRecord } from './types';
import { normalizeSearchText } from './registries';

export type DirectoryView = 'members' | 'roles' | 'invitations';
export const roleLabels: Record<string, string> = {viewer:'Xem dữ liệu', editor:'Biên tập', approver:'Phê duyệt', admin:'Quản trị viên'};
const base = BASE_ROLES.map(name => ({name, label: roleLabels[name], capability_roles: [name], enabled: true, revision: 0}));
type Action = {kind:'edit' | 'revoke'; member: TenantUserRecord} | {kind:'invite'} |
  {kind:'cancel'; invitation: OrganizationInvitation} | {kind:'role'; role: RoleDefinition};
const newRole = {name:'', label:'', enabled:true, capability_roles:['viewer'], revision:0};
const recipient = (invite: OrganizationInvitation) => invite.recipient_email || invite.recipient_subject;
const failure = (reason: unknown) => reason instanceof Error ? reason.message : 'Không thực hiện được thao tác.';
function status(invite: OrganizationInvitation) {
  if (invite.status === 'accepted') return 'Đã chấp nhận';
  if (invite.status === 'revoked') return 'Đã thu hồi';
  return Date.parse(invite.expires_at) <= Date.now() ? 'Đã hết hạn' : 'Đang chờ';
}

export function OrganizationDirectory({view, organization, onRename}: {view:DirectoryView; organization:string; onRename:()=>void}) {
  const {token, principal} = useIdentity();
  const {profile} = useOrganizations();
  const [filter, setFilter] = useState('');
  const [action, open] = useState<Action>();
  const [revision, reload] = useState(0);
  const [notice, inform] = useState('');
  const [error, setError] = useState('');
  const [data, setData] = useState<{members: TenantUserRecord[]; invites: OrganizationInvitation[]; roles: RoleDefinition[]}>();
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    setError(''); setData(undefined);
    void Promise.all([
      organizationRequest<TenantUserRecord[]>(token, '/api/organization/members', {signal}),
      organizationRequest<OrganizationInvitation[]>(token, '/api/organization/invitations', {signal}),
      organizationRequest<RoleDefinition[]>(token, '/api/admin/roles', {signal}),
    ]).then(([members, invites, roles]) => {
      if (!signal.aborted) setData({members, invites, roles:[...base, ...roles]});
    }).catch(reason => { if (!signal.aborted) setError(failure(reason)); });
    return () => controller.abort();
  }, [revision, token]);
  const labels = (roles: string[]) => roles.map(key => data?.roles.find(r => r.name === key)?.label ?? key).join(', ');
  const matches = (...fields: (string | null | undefined)[]) =>
    normalizeSearchText(fields.join(' ')).includes(normalizeSearchText(filter.trim()));
  const members = data?.members.map(m => m.user_id === principal?.user_id && profile?.display_name
    ? {...m, display_name:profile.display_name} : m)
    .filter(m => matches(m.display_name, m.email, m.user_id, labels(m.roles)));
  const invites = data?.invites.filter(i => matches(recipient(i), labels(i.roles), status(i)));
  const roles = data?.roles.filter(r => matches(r.name, r.label, labels(r.capability_roles)));
  const own = principal?.user_id;
  return <>
    <div className="org-bar">
      <strong>{organization}</strong>
      <button type="button" onClick={() => {inform(''); reload(n => n+1);}}><IconRefresh /> Làm mới</button>
      <button type="button" className="ovf-entry-button" disabled={!data} onClick={() => open(view === 'roles'
        ? {kind:'role', role:newRole} : {kind:'invite'})}><IconPlus />{view === 'roles' ? 'Tạo vai trò' : 'Mời thành viên'}</button>
    </div>
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">Đang tải…</p> : <>
      {notice && <p role="status">{notice}</p>}
      <input type="search" aria-label="Tìm kiếm" placeholder={view === 'members' ? 'Tìm theo tên, email hoặc vai trò' :
        view === 'invitations' ? 'Tìm theo người nhận hoặc trạng thái' : 'Tìm vai trò hoặc quyền'} value={filter} onChange={e => setFilter(e.target.value)} />
      <div className="org-list">
        {view === 'members' && members?.map(m => <article key={m.user_id}>
          {m.user_id === own && <AccountPhoto />}
          <div><strong>{m.display_name}{m.user_id === own && ' (Bạn)'}</strong>
            <small>{m.email || m.user_id}</small>
            <span>{labels(m.roles)} · {m.user_type === 'website' ? 'Portal' : 'Nội bộ'} · {m.status === 'active' ? 'Hoạt động' : 'Tạm ngừng'}</span>
          </div>
          {m.user_id === own ? <button onClick={onRename}>Đổi tên</button> :
            <button onClick={() => open({kind:'edit',member:m})}>Sửa quyền</button>}
          {m.user_id !== own && m.status === 'active' && <button className="org-danger" onClick={() => open({kind:'revoke', member:m})}>Thu hồi</button>}
        </article>)}
        {view === 'invitations' && invites?.map(i => <article key={i.id}>
          <div><strong>{recipient(i)}</strong><span>{labels(i.roles)} · {i.user_type === 'website' ? 'Portal' : 'Nội bộ'}</span>
            <small>{status(i)} · Hết hạn {new Date(i.expires_at).toLocaleString('vi-VN')}</small></div>
          {status(i) === 'Đang chờ' && <button className="org-danger" onClick={() => open({kind:'cancel', invitation:i})}>Thu hồi lời mời</button>}
        </article>)}
        {view === 'roles' && roles?.map(r => {
          const users = data.members.filter(m => m.roles.includes(r.name));
          const system = BASE_ROLES.includes(r.name);
          return <article key={r.name}>
            <div><strong>{r.label}</strong><span>{system ? 'Mặc định' : labels(r.capability_roles)} · {users.length} thành viên{!r.enabled && ' · Đã tắt'}</span></div>
            {!system && <button disabled={users.some(m => m.user_id === own)}
              title={users.some(m => m.user_id === own) ? 'Nhờ quản trị viên khác sửa vai trò đang gán cho bạn' : undefined}
              onClick={() => open({kind:'role',role:r})}>Sửa vai trò</button>}
          </article>;
        })}
        {!(view === 'members' ? members : view === 'roles' ? roles : invites)?.length &&
          <p>{filter ? 'Không có kết quả phù hợp.' : view === 'invitations' ? 'Chưa có lời mời.' : 'Chưa có thành viên.'}</p>}
      </div>
      {action && <DirectoryAction action={action} roles={data.roles} members={data.members} invites={data.invites}
        close={message => { open(undefined); if (message) { inform(message); reload(n => n+1); } }} />}
    </>}
  </>;
}

function Checks({options, values, change, legend}: {
  options:RoleDefinition[]; values:string[]; change:(values:string[]) => void; legend:string;
}) {
  return <fieldset><legend>{legend}</legend><div className="org-checks">
    {options.map(r => <label key={r.name}>
      <input type="checkbox" checked={values.includes(r.name)}
        onChange={e => change(e.target.checked ? [...values,r.name] : values.filter(key => key !== r.name))}/>
      {r.label}
    </label>)}
  </div></fieldset>;
}

function DirectoryAction({action, roles, members, invites, close}: {
  action:Action; roles:RoleDefinition[]; members:TenantUserRecord[]; invites:OrganizationInvitation[]; close:(message?:string) => void;
}) {
  const {token} = useIdentity();
  const member = action.kind === 'edit' ? action.member : undefined;
  const [kind, setKind] = useState(member?.user_type || 'system');
  const [assigned, assign] = useState(member?.roles ?? ['viewer']);
  const [mode, setMode] = useState('email');
  const [role, setRole] = useState(action.kind === 'role' ? action.role : newRole);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  const [copy, setCopy] = useState('');
  const [error, setError] = useState('');
  const allowed = (r:RoleDefinition, type:string) => r.enabled && (type !== 'website' || !r.capability_roles.includes('admin'));
  const choices = roles.filter(r => allowed(r,kind));
  const grantsAdmin = choices.some(r => assigned.includes(r.name) && r.capability_roles.includes('admin'));
  const invalid = assigned.filter(name => !choices.some(r => r.name === name));
  const usedBy = members.filter(m => m.roles.includes(role.name));
  const affectsPortal = usedBy.some(m => m.user_type === 'website') ||
    invites.some(i => i.user_type === 'website' && i.roles.includes(role.name) && status(i) === 'Đang chờ');
  const title = action.kind === 'edit' ? 'Sửa quyền thành viên'
    : action.kind === 'role' ? role.revision ? 'Sửa vai trò' : 'Tạo vai trò'
    : action.kind === 'revoke' ? 'Thu hồi quyền truy cập?' : action.kind === 'cancel' ? 'Thu hồi lời mời?'
    : link ? 'Lời mời đã tạo' : 'Mời thành viên';
  const confirm = action.kind === 'revoke' || action.kind === 'cancel';
  const dismiss = () => close(link ? 'Đã tạo lời mời.' : undefined);
  async function submit(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || link) return;
    const fields = new FormData(event.currentTarget);
    const value = (key:string) => String(fields.get(key) ?? '').trim();
    setBusy(true); setError('');
    try {
      if (action.kind === 'invite') {
        const result = await organizationRequest<{invitation_token:string}>(token, '/api/organization/invitations', {
          method:'POST', body:JSON.stringify({[mode]:value('recipient'), roles:assigned, user_type:kind, expires_in_hours:Number(value('hours'))})
        });
        setLink(location.origin + '/invite#token=' + encodeURIComponent(result.invitation_token));
      } else if (action.kind === 'edit') {
        const m = action.member;
        if (!value('display')) throw new Error('Nhập tên hiển thị của thành viên.');
        if (!validNameLength(value('display'))) throw new Error(`Tên hiển thị tối đa ${DISPLAY_NAME_LIMIT} ký tự.`);
        await organizationRequest(token, '/api/organization/members', {method:'PUT', body:JSON.stringify({
          user_id:m.user_id, display_name:value('display'), email:m.email || null, roles:assigned, user_type:kind,
          status:value('status'),
        })});
        close('Đã cập nhật thành viên.');
      } else if (action.kind === 'role') {
        if (BASE_ROLES.includes(role.name) || role.name.startsWith('system')) throw new Error('Mã vai trò này được dành cho hệ thống.');
        await organizationRequest(token, '/api/admin/roles', {method:'POST', body:JSON.stringify({
          name:role.name, label:role.label.trim(), enabled:role.enabled, capability_roles:role.capability_roles,
          expected_revision:role.revision || null,
        })});
        window.dispatchEvent(new Event('ovf:roles-changed'));
        close('Đã lưu vai trò ' + role.label + '.');
      } else {
        const target = action.kind === 'cancel' ? 'invitations/' + encodeURIComponent(action.invitation.id) : 'members/' + encodeURIComponent(action.member.user_id);
        await organizationRequest(token, '/api/organization/' + target, {method:'DELETE'});
        close(action.kind === 'cancel' ? 'Đã thu hồi lời mời.' : 'Đã thu hồi quyền truy cập.');
      }
    } catch (reason) { setError(failure(reason)); }
    finally { setBusy(false); }
  }
  return <OrganizationDialog title={title} busy={busy} close={dismiss}>
    {member && <p>{member.display_name} · {member.email || member.user_id}</p>}
    {link ? <>
      <p>Liên kết chỉ hiện lần này. Hãy sao chép và gửi riêng cho người nhận.</p>
      <textarea aria-label="Liên kết lời mời" rows={3} value={link} readOnly spellCheck={false} onFocus={e => e.target.select()}/>
      <button className="ovf-entry-button" onClick={async () => {
        try {await navigator.clipboard.writeText(link); setCopy('Đã sao chép liên kết.');}
        catch { setCopy('Chọn liên kết trong ô trên và sao chép thủ công.'); }
      }}>Sao chép liên kết</button>
      <p role="status">{copy}</p>
    </> : <form className="ovf-org-form" onSubmit={submit}>
      {action.kind === 'revoke' && <p>{action.member.display_name} sẽ mất quyền vào tổ chức và các phiên hiện tại sẽ kết thúc.</p>}
      {action.kind === 'cancel' && <p>Liên kết đã gửi cho {recipient(action.invitation)} sẽ hết hiệu lực ngay.</p>}
      {action.kind === 'role' && <>
        <label>Mã vai trò<input required maxLength={64} pattern="[a-z][a-z0-9_\-]{0,63}" placeholder="ke_toan" readOnly={role.revision > 0}
          value={role.name} onChange={e => setRole({...role, name:e.target.value.toLowerCase()})}/></label>
        <label>Tên vai trò<input required maxLength={100} placeholder="Kế toán" value={role.label} onChange={e => setRole({...role,label:e.target.value})}/></label>
        <Checks legend="Quyền cơ bản" options={base.filter(r => !affectsPortal || r.name !== 'admin')} values={role.capability_roles}
          change={capability_roles => setRole({...role, capability_roles})}/>
        <label className="org-check"><input type="checkbox" checked={role.enabled} onChange={e => setRole({...role,enabled:e.target.checked})}/>Cho phép sử dụng</label>
        {affectsPortal && <p>Vai trò đang dùng cho Portal nên không thể cấp quyền quản trị.</p>}
        {!!usedBy.length && <p>Thay đổi sẽ áp dụng cho {usedBy.length} thành viên đang có vai trò này.</p>}
      </>}
      {action.kind === 'invite' && <>
        <label>Địa chỉ lời mời<select value={mode} onChange={e => setMode(e.target.value)}>
          <option value="email">Email đã xác minh</option><option value="subject">Mã danh tính</option>
        </select></label>
        <label>{mode === 'email' ? 'Email người nhận' : 'Mã danh tính'}<input key={mode} name="recipient" required autoComplete="off"
          type={mode === 'email' ? 'email' : 'text'} maxLength={mode === 'email' ? 320 : 200}/></label>
        <label>Hiệu lực (giờ)<input type="number" name="hours" min={1} max={168} required defaultValue={72}/></label>
      </>}
      {member && <label>Tên hiển thị<input name="display" defaultValue={member.display_name} required /></label>}
      {(action.kind === 'invite' || member) && <>
        <label>Loại thành viên<select value={kind} onChange={e => {
          const next = e.target.value === 'website' ? 'website' : 'system';
          setKind(next); assign(assigned.filter(key => roles.some(r => r.name === key && allowed(r,next))));
        }}><option value="system">Nội bộ</option><option value="website">Bên ngoài · Portal</option></select></label>
        <Checks legend="Vai trò được cấp" options={choices} values={assigned} change={assign}/>
        {!!invalid.length && <button type="button" onClick={() => assign(assigned.filter(key => !invalid.includes(key)))}>Bỏ vai trò không còn khả dụng ({invalid.join(', ')})</button>}
        {member && <label>Trạng thái<select name="status" defaultValue={member.status}>
          <option value="active">Hoạt động / cấp lại quyền</option><option value="suspended">Tạm ngừng</option>
        </select></label>}
      </>}
      {(((member || action.kind === 'invite') && grantsAdmin) || (action.kind === 'role' && role.capability_roles.includes('admin'))) &&
        <label className="org-check"><input type="checkbox" required/>Tôi xác nhận cấp quyền quản trị tổ chức</label>}
      {error && <p role="alert">{error}</p>}
      <div className="org-actions">
        <button type="button" onClick={dismiss} disabled={busy}>Hủy</button>
        <button className={'ovf-entry-button' + (confirm ? ' is-destructive' : '')} disabled={busy ||
          (!!(member || action.kind === 'invite') && (!assigned.length || !!invalid.length)) ||
          (action.kind === 'role' && (!role.label.trim() || !role.capability_roles.length || (affectsPortal && role.capability_roles.includes('admin'))))}>
          {busy ? 'Đang lưu…' : confirm ? 'Xác nhận thu hồi' : action.kind === 'role' ? 'Lưu vai trò' :
            action.kind === 'invite' ? 'Tạo lời mời' : 'Lưu quyền thành viên'}
        </button>
      </div>
    </form>}
  </OrganizationDialog>;
}
