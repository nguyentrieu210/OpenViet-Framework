import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IconHome, IconPlus, IconRefresh, IconUserGroup, IconSafe, IconArrowRight } from '@arco-design/web-react/icon';
import { useIdentity } from './identity/IdentityContext';
import { navigate } from './identity/navigation';
import { clearInvitation, organizationRequest, rememberInvitation, type IdentityProfile, type OrganizationInvitation, type OrganizationSessionResult } from './identity/organizations';
import type { TenantUserRecord } from './types';
import './organizations.css';

export function useOrganizations(enabled = true) {
  const identity = useIdentity();
  const [profile, setProfile] = useState<IdentityProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(v => v + 1), []);
  useEffect(() => {
    if (!enabled || !identity.identityToken || !identity.config?.organizations_enabled) return;
    const controller = new AbortController();
    setLoading(true); setError('');
    void organizationRequest<IdentityProfile>(identity.identityToken, '/api/identity', { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setProfile(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Không tải được tổ chức.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [enabled, identity.identityToken, identity.config?.organizations_enabled, revision]);
  return { profile, loading, error, reload };
}

function ErrorNotice({ message }: { message: string }) {
  return message ? <p className="ovf-entry-notice is-error" role="alert">{message}</p> : null;
}

export function OrganizationSwitcher({ compact = false }: { compact?: boolean }) {
  const identity = useIdentity();
  const { profile, loading, error, reload } = useOrganizations();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const current = profile?.organizations.find(org => org.tenant_id === identity.principal?.tenant_id);
  const [target, setTarget] = useState(identity.principal?.tenant_id || '');
  useEffect(() => { setTarget(identity.principal?.tenant_id || ''); }, [identity.principal?.tenant_id]);
  if (!identity.config?.organizations_enabled) return null;
  const switchTo = async (tenant: string) => {
    if (!tenant || busy) return;
    setBusy(true); setFailure('');
    try {
      const session = await organizationRequest<OrganizationSessionResult>(identity.identityToken, '/api/organizations/' + encodeURIComponent(tenant) + '/session', { method: 'POST' });
      await identity.adoptOrganizationSession(session);
      navigate(session.organization.can_access_workbench ? '/apps' : '/portal');
    } catch (reason) { setFailure(reason instanceof Error ? reason.message : 'Không chuyển được tổ chức.'); }
    finally { setBusy(false); }
  };
  return <section className={'ovf-org-selector' + (compact ? ' is-compact' : '')} aria-label="Chọn tổ chức">
    <div className="ovf-org-selector-heading"><span className="ovf-entry-tenant-icon"><IconHome /></span><div><span>Tổ chức hiện tại</span><strong>{current?.name || identity.principal?.tenant_id || 'Chưa chọn tổ chức'}</strong></div></div>
    <form className="ovf-org-switch-form" onSubmit={event => { event.preventDefault(); void switchTo(target); }}>
      <label htmlFor={compact ? 'org-switch-compact' : 'org-switch'}>Không gian tổ chức</label>
      <select id={compact ? 'org-switch-compact' : 'org-switch'} value={target} onChange={event => setTarget(event.target.value)} disabled={busy || loading}>
        <option value="">Chọn tổ chức…</option>
        {profile?.organizations.map(org => <option key={org.tenant_id} value={org.tenant_id} disabled={org.status !== 'active'}>{org.name}{org.status !== 'active' ? ' — Đã ngừng quyền truy cập' : ''}</option>)}
      </select>
      <button className="ovf-entry-button is-secondary" disabled={busy || !target || target === identity.principal?.tenant_id}>{busy ? 'Đang chuyển…' : 'Chuyển tổ chức'}</button>
    </form>
    <div className="ovf-org-links"><button type="button" className="ovf-entry-text-button" onClick={() => navigate('/setup')}><IconPlus /> Tạo tổ chức mới</button><button type="button" className="ovf-entry-text-button" onClick={reload} disabled={loading}><IconRefresh /> Làm mới</button></div>
    <ErrorNotice message={failure || error} />
  </section>;
}

export function OrganizationSetup() {
  const identity = useIdentity();
  const { profile, loading, error, reload } = useOrganizations();
  const [name, setName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const request = useRef({ key: '', name: '', displayName: '' });
  useEffect(() => { if (!displayName && profile?.display_name) setDisplayName(profile.display_name); }, [profile?.display_name, displayName]);
  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setFailure('');
    if (!request.current.key || request.current.name !== name.trim() || request.current.displayName !== displayName.trim()) {
      request.current = { key: window.crypto.randomUUID(), name: name.trim(), displayName: displayName.trim() };
    }
    try {
      const session = await organizationRequest<OrganizationSessionResult>(identity.identityToken, '/api/organizations', {
        method: 'POST', body: JSON.stringify({ name: request.current.name, display_name: request.current.displayName, idempotency_key: request.current.key }),
      });
      await identity.adoptOrganizationSession(session);
      navigate('/apps');
    } catch (reason) { setFailure(reason instanceof Error ? reason.message : 'Không tạo được tổ chức.'); reload(); }
    finally { setBusy(false); }
  };
  return <div className="ovf-entry-dashboard">
    <section className="ovf-entry-page-heading"><div><p className="ovf-entry-eyebrow">BẮT ĐẦU KHÔNG GIAN LÀM VIỆC</p><h1 tabIndex={-1}>Tổ chức của bạn</h1><p>Tạo một không gian riêng hoặc chọn tổ chức đã mời bạn tham gia.</p></div></section>
    {loading && <p role="status">Đang kiểm tra các tổ chức của tài khoản…</p>}
    <ErrorNotice message={failure || error} />
    <div className="ovf-org-setup-grid">
      <section className="ovf-entry-account-card">
        <span className="ovf-entry-small-icon"><IconPlus /></span><h2>Tạo tổ chức mới</h2>
        <p>Bạn sẽ là quản trị viên đầu tiên của tổ chức mới. Dữ liệu và thành viên được quản lý riêng trong tổ chức này.</p>
        <form className="ovf-org-form" onSubmit={event => void create(event)}>
          <label htmlFor="org-name">Tên tổ chức</label>
          <input id="org-name" value={name} onChange={event => setName(event.target.value)} placeholder="Công ty, nhóm hoặc đơn vị của bạn" maxLength={200} required disabled={busy} />
          <label htmlFor="org-owner-name">Tên hiển thị của bạn</label>
          <input id="org-owner-name" autoComplete="name" value={displayName} onChange={event => setDisplayName(event.target.value)} maxLength={200} required disabled={busy} />
          <button className="ovf-entry-button" type="submit" disabled={busy || !name.trim() || !displayName.trim()}>{busy ? 'Đang khởi tạo…' : 'Tạo tổ chức và bắt đầu'}<IconArrowRight /></button>
        </form>
      </section>
      <section className="ovf-entry-account-card"><span className="ovf-entry-small-icon"><IconUserGroup /></span><h2>Tham gia tổ chức có sẵn</h2>
        <p>Quản trị viên của tổ chức cần gửi lời mời cho đúng tài khoản của bạn. Với lời mời qua email, email phải được xác minh tại dịch vụ tài khoản.</p>
        {profile?.email && <p className="ovf-org-identity-email">{profile.email} <span className={'ovf-org-status ' + (profile.email_verified ? 'is-active' : '')}>{profile.email_verified ? 'Đã xác minh' : 'Chưa xác minh'}</span></p>}
        <button className="ovf-entry-button is-secondary" type="button" onClick={() => navigate('/invite')}>Nhập mã lời mời</button>
        {!!profile?.organizations.length && <div className="ovf-org-existing"><h3>Các tổ chức đã tham gia</h3><OrganizationSwitcher /></div>}
        {!loading && profile?.organizations.length === 0 && <p className="ovf-entry-caption">Tài khoản này chưa có quyền vào tổ chức nào.</p>}
        <p className="ovf-entry-caption"><IconSafe /> Việc tạo tài khoản hoặc tổ chức mới không cấp quyền vào dữ liệu của đơn vị khác.</p>
      </section>
    </div>
  </div>;
}

export function InvitationAcceptance() {
  const identity = useIdentity();
  const [token, setToken] = useState(rememberInvitation);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const accept = async (event: React.FormEvent) => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      const session = await organizationRequest<OrganizationSessionResult>(identity.identityToken, '/api/invitations/accept', { method: 'POST', body: JSON.stringify({ invitation_token: token.trim() }) });
      await identity.adoptOrganizationSession(session); clearInvitation(); setToken('');
      navigate(session.organization.can_access_workbench ? '/apps' : '/portal');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không nhận được lời mời.'); }
    finally { setBusy(false); }
  };
  return <div className="ovf-entry-dashboard ovf-org-invitation-page"><section className="ovf-entry-account-card">
    <span className="ovf-entry-small-icon"><IconUserGroup /></span><h1 tabIndex={-1}>Tham gia tổ chức</h1>
    <p>Nhận lời mời bằng tài khoản được quản trị viên chỉ định. Lời mời cấp đúng vai trò và loại tài khoản đã được duyệt.</p>
    <ErrorNotice message={error} />
    <form className="ovf-org-form" onSubmit={event => void accept(event)}>
      <label htmlFor="org-invite-token">Mã lời mời</label><textarea id="org-invite-token" value={token} onChange={event => setToken(event.target.value)} rows={3} spellCheck={false} autoComplete="off" maxLength={100} required disabled={busy} />
      <button className="ovf-entry-button" type="submit" disabled={busy || !token.trim()}>{busy ? 'Đang xác minh lời mời…' : 'Chấp nhận lời mời'}</button>
    </form>
    <p className="ovf-entry-caption">Nếu lời mời không còn hiệu lực, quản trị viên cần tạo lời mời mới. Không gửi mã lời mời cho người khác.</p>
    <button className="ovf-entry-text-button" type="button" onClick={() => navigate('/setup')}>Về các tổ chức của bạn</button>
  </section></div>;
}

export function OrganizationDirectory() {
  const identity = useIdentity();
  const admin = identity.principal?.capability_roles?.includes('admin') || identity.principal?.roles.includes('admin');
  const [members, setMembers] = useState<TenantUserRecord[]>([]);
  const [invitations, setInvitations] = useState<OrganizationInvitation[]>([]);
  const [roles, setRoles] = useState<{ name: string; label: string }[]>([]);
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [recipientMode, setRecipientMode] = useState<'email' | 'subject'>('email');
  const [role, setRole] = useState('viewer');
  const [userType, setUserType] = useState<'system' | 'website'>('system');
  const [expiryHours, setExpiryHours] = useState(72);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [editing, setEditing] = useState<TenantUserRecord | null>(null);
  const [revision, setRevision] = useState(0);
  const [confirmRevoke, setConfirmRevoke] = useState<TenantUserRecord | null>(null);
  useEffect(() => {
    if (!admin || !identity.config?.organizations_enabled) return;
    const controller = new AbortController(); setError('');
    void Promise.all([
      organizationRequest<TenantUserRecord[]>(identity.token, '/api/organization/members', { signal: controller.signal }),
      organizationRequest<OrganizationInvitation[]>(identity.token, '/api/organization/invitations', { signal: controller.signal }),
      organizationRequest<{ name: string; label: string; enabled: boolean }[]>(identity.token, '/api/admin/roles', { signal: controller.signal }).catch(() => []),
    ]).then(([users, invites, custom]) => { if (!controller.signal.aborted) { setMembers(users); setInvitations(invites); setRoles(custom.filter(value => value.enabled)); } })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Không tải được danh sách thành viên.'); });
    return () => controller.abort();
  }, [admin, identity.token, identity.config?.organizations_enabled, revision]);
  if (!identity.config?.organizations_enabled) return null;
  const roleOptions = [{ name: 'viewer', label: 'Xem dữ liệu' }, { name: 'editor', label: 'Biên tập' }, { name: 'approver', label: 'Phê duyệt' }, { name: 'admin', label: 'Quản trị viên' }, ...roles];
  const run = async (operation: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError('');
    try { await operation(); setRevision(value => value + 1); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không lưu được thay đổi.'); }
    finally { setBusy(false); }
  };
  const createInvitation = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const created = await organizationRequest<{ invitation: OrganizationInvitation; invitation_token: string }>(identity.token, '/api/organization/invitations', {
        method: 'POST', body: JSON.stringify({ email: recipientMode === 'email' ? email.trim() : null, subject: recipientMode === 'subject' ? subject.trim() : null, roles: [role], user_type: userType, expires_in_hours: expiryHours }),
      });
      setLink(new URL('/invite#token=' + encodeURIComponent(created.invitation_token), window.location.origin).toString());
      setCopyStatus(''); setEmail(''); setSubject('');
    });
  };
  const saveMember = (event: React.FormEvent) => {
    event.preventDefault(); if (!editing) return;
    void run(async () => {
      await organizationRequest<TenantUserRecord>(identity.token, '/api/organization/members', { method: 'PUT', body: JSON.stringify({ user_id: editing.user_id, display_name: editing.display_name, email: editing.email || null, roles: editing.roles, status: editing.status, user_type: editing.user_type }) });
      setEditing(null);
    });
  };
  return <section className="ovf-org-directory">
    <OrganizationSwitcher />
    {admin && <><div className="ovf-entry-section-heading"><div><h2>Thành viên và lời mời</h2><p>Vai trò được áp dụng ở server; thay đổi quyền có hiệu lực với cả phiên đang mở.</p></div><button className="ovf-entry-text-button" type="button" onClick={() => setRevision(value => value + 1)}><IconRefresh /> Làm mới</button></div>
      <ErrorNotice message={error} />
      <div className="ovf-org-admin-grid">
        <section className="ovf-entry-account-card"><h3>Mời thành viên</h3>
          <form className="ovf-org-form" onSubmit={createInvitation}>
            <label htmlFor="org-recipient-mode">Địa chỉ lời mời</label><select id="org-recipient-mode" value={recipientMode} onChange={event => setRecipientMode(event.target.value as 'email' | 'subject')}><option value="email">Email đã xác minh</option><option value="subject">Mã danh tính tại nhà cung cấp</option></select>
            {recipientMode === 'email' ? <><label htmlFor="org-invite-email">Email người nhận</label><input id="org-invite-email" type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="off" maxLength={320} required /></> : <><label htmlFor="org-invite-subject">Mã danh tính (subject)</label><input id="org-invite-subject" value={subject} onChange={event => setSubject(event.target.value)} maxLength={200} required /><p className="ovf-entry-caption">Người nhận lấy mã này từ phần Danh tính xác thực trong trang Tài khoản.</p></>}
            <label htmlFor="org-invite-role">Vai trò được cấp</label><select id="org-invite-role" value={role} onChange={event => setRole(event.target.value)}>{roleOptions.filter(value => userType !== 'website' || value.name !== 'admin').map(value => <option key={value.name} value={value.name}>{value.label}</option>)}</select>
            <label htmlFor="org-invite-type">Loại thành viên</label><select id="org-invite-type" value={userType} onChange={event => { const next = event.target.value as 'system' | 'website'; setUserType(next); if (next === 'website' && role === 'admin') setRole('viewer'); }}><option value="system">Nội bộ — Workbench</option><option value="website">Bên ngoài — Portal</option></select>
            <label htmlFor="org-invite-expiry">Hiệu lực (giờ)</label><input id="org-invite-expiry" type="number" min={1} max={168} value={expiryHours} onChange={event => setExpiryHours(Number(event.target.value))} required />
            <button className="ovf-entry-button" type="submit" disabled={busy}>{busy ? 'Đang lưu…' : 'Tạo lời mời'}</button>
          </form>
          {link && <div className="ovf-org-invite-created" role="status"><h4>Lời mời đã tạo</h4><p>Sao chép liên kết này và gửi riêng cho người nhận. Liên kết chỉ được hiển thị lần này.</p><label htmlFor="org-invitation-link">Liên kết lời mời</label><textarea id="org-invitation-link" value={link} readOnly rows={3} spellCheck={false} /><button type="button" className="ovf-entry-button is-secondary" onClick={() => { void navigator.clipboard.writeText(link).then(() => setCopyStatus('Đã sao chép liên kết.')).catch(() => setCopyStatus('Hãy chọn và sao chép liên kết trong ô phía trên.')); }}>Sao chép liên kết</button><p>{copyStatus}</p></div>}
        </section>
        <section className="ovf-entry-account-card ovf-org-members-card"><h3>Thành viên hiện tại</h3>
          <div className="ovf-org-member-list">{members.map(member => <article key={member.user_id}><div><strong>{member.display_name}</strong><span>{member.email || member.user_id}</span><small>{member.roles.join(', ')} · {member.user_type === 'website' ? 'Portal' : 'Nội bộ'} · {member.status === 'active' ? 'Đang hoạt động' : 'Đã tạm ngừng'}</small></div><div className="ovf-org-member-actions"><button type="button" className="ovf-entry-text-button" disabled={busy} onClick={() => setEditing({ ...member, roles: [...member.roles] })}>Sửa quyền</button>{member.user_id !== identity.principal?.user_id && <button type="button" className="ovf-entry-text-button is-danger" disabled={busy || member.status !== 'active'} onClick={() => setConfirmRevoke(member)}>Thu hồi</button>}</div></article>)}</div>
          {!members.length && <p>Chưa có thành viên trong danh bạ.</p>}
        </section>
      </div>
      {editing && <section className="ovf-entry-account-card ovf-org-edit-member"><h3>Sửa thành viên: {editing.display_name}</h3><form className="ovf-org-form" onSubmit={saveMember}>
        <label htmlFor="org-member-name">Tên hiển thị</label><input id="org-member-name" value={editing.display_name} onChange={event => setEditing({ ...editing, display_name: event.target.value })} required maxLength={200} />
        <fieldset><legend>Vai trò</legend><div className="ovf-org-role-options">{roleOptions.map(value => <label key={value.name}><input type="checkbox" checked={editing.roles.includes(value.name)} onChange={event => setEditing({ ...editing, roles: event.target.checked ? [...editing.roles, value.name] : editing.roles.filter(roleName => roleName !== value.name) })} />{value.label}</label>)}</div></fieldset>
        <label htmlFor="org-member-type">Loại thành viên</label><select id="org-member-type" value={editing.user_type || 'system'} onChange={event => setEditing({ ...editing, user_type: event.target.value as 'system' | 'website' })}><option value="system">Nội bộ</option><option value="website">Portal</option></select>
        <label htmlFor="org-member-status">Trạng thái</label><select id="org-member-status" value={editing.status} onChange={event => setEditing({ ...editing, status: event.target.value as 'active' | 'suspended' })}><option value="active">Hoạt động / cấp lại quyền</option><option value="suspended">Tạm ngừng</option></select>
        <div className="ovf-entry-actions"><button className="ovf-entry-button" type="submit" disabled={busy || editing.roles.length === 0}>Lưu quyền thành viên</button><button className="ovf-entry-button is-secondary" type="button" onClick={() => setEditing(null)}>Hủy</button></div>
      </form></section>}
      {confirmRevoke && <section className="ovf-entry-notice" role="alertdialog" aria-labelledby="org-revoke-title"><h3 id="org-revoke-title">Thu hồi quyền của {confirmRevoke.display_name}?</h3><p>Thành viên sẽ mất quyền vào tổ chức và các phiên tổ chức đang mở sẽ bị vô hiệu hóa. Quản trị viên có thể cấp lại quyền trong danh bạ.</p><div className="ovf-entry-actions"><button className="ovf-entry-button" type="button" disabled={busy} onClick={() => void run(async () => { await organizationRequest(identity.token, '/api/organization/members/' + encodeURIComponent(confirmRevoke.user_id), { method: 'DELETE' }); setConfirmRevoke(null); })}>Xác nhận thu hồi</button><button type="button" className="ovf-entry-button is-secondary" onClick={() => setConfirmRevoke(null)}>Giữ thành viên</button></div></section>}
      <section className="ovf-entry-account-card ovf-org-invitations"><h3>Lịch sử lời mời</h3><div className="ovf-org-invitation-list">{invitations.map(invitation => <article key={invitation.id}><div><strong>{invitation.recipient_email || invitation.recipient_subject}</strong><span>{invitation.roles.join(', ')} · {invitation.user_type === 'website' ? 'Portal' : 'Nội bộ'}</span><small>{invitation.status === 'accepted' ? 'Đã chấp nhận' : invitation.status === 'revoked' ? 'Đã thu hồi' : Date.parse(invitation.expires_at) <= Date.now() ? 'Đã hết hạn' : 'Đang chờ'} · Hết hạn {new Date(invitation.expires_at).toLocaleString('vi-VN')}</small></div>{invitation.status === 'pending' && <button type="button" className="ovf-entry-text-button is-danger" disabled={busy} onClick={() => void run(async () => { await organizationRequest(identity.token, '/api/organization/invitations/' + invitation.id, { method: 'DELETE' }); })}>Thu hồi lời mời</button>}</article>)}</div>{!invitations.length && <p>Chưa có lời mời.</p>}</section>
    </>}
  </section>;
}

export function VerifiedIdentityDetails() {
  const identity = useIdentity();
  const { profile, error } = useOrganizations();
  if (!identity.config?.organizations_enabled) return null;
  return <section className="ovf-entry-account-card ovf-org-verified"><h2>Danh tính xác thực</h2><p>Mã danh tính ổn định tại dịch vụ tài khoản, dùng khi quản trị viên mời bạn bằng mã.</p><ErrorNotice message={error} />{profile && <dl className="ovf-entry-account-details"><div><dt>Nhà cung cấp</dt><dd>{profile.issuer}</dd></div><div><dt>Mã danh tính (subject)</dt><dd><code>{profile.subject}</code></dd></div><div><dt>Email</dt><dd>{profile.email || 'Chưa được nhà cung cấp chia sẻ'}{profile.email && <span className="ovf-org-status">{profile.email_verified ? 'Đã xác minh' : 'Chưa xác minh'}</span>}</dd></div></dl>}</section>;
}
