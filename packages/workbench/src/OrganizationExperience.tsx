import { AccountPhoto } from './identity/AccountPhoto';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IconCamera, IconEdit, IconHome, IconPlus, IconRefresh, IconUserGroup, IconSafe, IconArrowRight, IconCheckCircleFill, IconCheck, IconDown, IconSettings } from '@arco-design/web-react/icon';
import { useIdentity } from './identity/IdentityContext';
import { afterOrganization, navigate, openStoreTool, safeReturnTo } from './identity/navigation';
import { clearInvitation, DISPLAY_NAME_LIMIT, validNameLength, organizationRequest, parseInvitation, rememberInvitation, type IdentityProfile, type OrganizationSessionResult } from './identity/organizations';
import { StoreDialog, useAppearance } from './components/Appearance';
import { BrandName, ProductMark } from './components/ProductMark';
import './organizations.css';
import './organization-dialog.css';

export function OrganizationDialog({ title, children, busy, navigation, close }: {
  title: string; children: React.ReactNode; busy?: boolean; navigation?: React.ReactNode; close?: () => void;
}) {
  const appearance = useAppearance();
  const id = React.useId();
  const brand = <div className="ovf-dialog-brand"><ProductMark /><BrandName name="OpenViệt Framework" /></div>;
  return <StoreDialog label={id} theme={appearance?.theme} className={'ovf-org-modal' + (navigation ? ' ovf-account' : '')}
    onDismiss={() => {
      if (busy) return;
      if (close) close();
      else if (history.state?.storeDialog) history.back();
      else navigate('/', {replace:true});
    }}>
    <section className="org-content">
      {navigation ? <aside className="account-sidebar">{brand}{navigation}</aside> : !close && brand}
      <h1 id={id} tabIndex={-1} data-initial-focus>{title}</h1>
      {children}
    </section>
  </StoreDialog>;
}

export function ProfileLine({profile, onEdit, onRename}: {profile: IdentityProfile; onEdit?: () => void; onRename?: () => void}) {
  const face = <span className="org-avatar" aria-hidden="true"><AccountPhoto>{(profile.display_name?.trim() || profile.email || 'O').split(/\s+/).slice(-2).map(part => part[0]).join('').toUpperCase()}</AccountPhoto></span>;
  return <div className="org-profile">
    {onEdit ? <button type="button" className="photo-trigger" onClick={onEdit}
      title="Đổi ảnh đại diện" aria-label="Đổi ảnh đại diện">
      {face}<span className="photo-camera"><IconCamera aria-hidden="true" /></span>
    </button> : face}
    <div><div className="profile-name"><strong>{profile.display_name?.trim() || 'OpenViệt ID'}</strong>
        {onRename && <button type="button" aria-label="Sửa tên hiển thị" title="Sửa tên hiển thị" onClick={onRename}>
          <IconEdit aria-hidden="true" />
        </button>}
      </div>
      {profile.email && <><span>{profile.email}</span>
        <small className={profile.email_verified ? 'org-badge' : ''}>{profile.email_verified ?
          <><IconCheckCircleFill aria-hidden="true" /> Đã xác minh</> : 'Chưa xác minh'}</small></>}
    </div>
  </div>;
}

export const OrganizationsContext = React.createContext<ReturnType<typeof useAccountProfile> | null>(null);
export function useOrganizations() {
  const account = React.useContext(OrganizationsContext);
  if (!account) throw new Error('Account profile provider missing');
  return account;
}

export function useAccountProfile(enabled: boolean) {
  const identity = useIdentity();
  const token = enabled && identity.config?.organizations_enabled ? identity.identityToken : '';
  return useProfileForSession(token, identity.principal?.tenant_id);
}

export function useProfileForSession(token: string, tenantId?: string) {
  const [loaded, setLoaded] = useState<{token: string; value: IdentityProfile} | null>(null);
  const profile = token && loaded?.token === token ? loaded.value : null;
  const channel = useRef<BroadcastChannel | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(v => v + 1), []);
  useEffect(() => {
    if (!token) return;
    if (typeof BroadcastChannel === 'function') {
      channel.current = new BroadcastChannel('ovf:account-profile');
      channel.current.onmessage = reload;
    }
    return () => {
      channel.current?.close();
      channel.current = null;
    };
  }, [token, reload]);
  function updateProfile(change: Pick<IdentityProfile, 'account_name' | 'avatar' | 'appearance'>) {
    setLoaded(current => {
      if (!current || current.token !== token) return current;
      const previous = current.value;
      if (change.appearance && change.appearance.revision < (previous.appearance?.revision ?? 0)) return current;
      if (change.avatar && change.avatar.revision < (previous.avatar?.revision ?? 0)) return current;
      if (change.account_name && change.account_name.revision < (previous.account_name?.revision ?? 0)) return current;
      return {token, value: {...previous, ...change}};
    });
    channel.current?.postMessage('refresh');
  }
  useEffect(() => {
    if (!token) { setLoaded(null); setLoading(false); setError(''); return; }
    const controller = new AbortController();
    setLoading(true); setError('');
    void organizationRequest<IdentityProfile>(token, '/api/identity', { signal: controller.signal })
      .then(value => {
        if (!controller.signal.aborted) setLoaded(current => {
          const previous = current?.token === token ? current.value : undefined;
          if (previous?.appearance && previous.appearance.revision > (value.appearance?.revision ?? 0)) value.appearance = previous.appearance;
          if (previous?.avatar && previous.avatar.revision > (value.avatar?.revision ?? 0)) value.avatar = previous.avatar;
          if (previous?.account_name && previous.account_name.revision > (value.account_name?.revision ?? 0)) value.account_name = previous.account_name;
          return {token, value};
        });
      })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Không tải được tổ chức.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token, tenantId, revision]);
  const accountName = profile?.account_name?.display_name || profile?.display_name?.trim();
  return {
    profile: profile && accountName ? { ...profile, display_name: accountName } : profile,
    loading, error, reload,
    applyAppearance: (appearance: NonNullable<IdentityProfile['appearance']>) => updateProfile({appearance}),
    applyAvatar: (avatar: NonNullable<IdentityProfile['avatar']>) => updateProfile({avatar}),
    applyName: (name: NonNullable<IdentityProfile['account_name']>) => updateProfile({account_name:name}),
  };
}

function ErrorNotice({ message }: { message: string }) {
  return message ? <p className="ovf-entry-notice is-error" role="alert">{message}</p> : null;
}

function useOrganizationSwitch() {
  const identity = useIdentity();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const switchTo = async (tenant: string) => {
    if (!tenant || busy || tenant === identity.principal?.tenant_id) return;
    setBusy(true); setFailure('');
    try {
      const session = await organizationRequest<OrganizationSessionResult>(identity.identityToken, '/api/organizations/' + encodeURIComponent(tenant) + '/session', { method: 'POST' });
      await identity.adoptOrganizationSession(session);
      navigate(afterOrganization(session.organization.can_access_workbench), {replace:true});
    } catch (reason) { setFailure(reason instanceof Error ? reason.message : 'Không chuyển được tổ chức.'); }
    finally { setBusy(false); }
  };
  return { busy, failure, switchTo };
}

export function OrganizationMenu({ name, manage }: { name?: string; manage: () => void }) {
  const { principal } = useIdentity();
  const { profile, loading, error, reload } = useOrganizations();
  const { busy, failure, switchTo } = useOrganizationSwitch();
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = React.useId();
  const active = profile?.organizations.filter(org => org.status === 'active') ?? [];
  function close() {
    setOpen(false);
    trigger.current?.focus({preventScroll:true});
  }
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (!host.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  return <div className="wh-org-host" ref={host}>
    <button ref={trigger} type="button" className="wh-org" title={name || 'Chọn tổ chức'} aria-label="Chọn tổ chức"
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
      <IconUserGroup /><span>{name || 'Tổ chức'}</span><IconDown />
    </button>
    {open && <section className="wh-org-menu" id={id} aria-label="Tổ chức của bạn" aria-busy={busy || loading}>
      <strong>Tổ chức của bạn</strong>
      <div className="wh-org-options">
        {active.map(org => {
          const current = org.tenant_id === principal?.tenant_id;
          return <button key={org.tenant_id} type="button" aria-current={current || undefined} disabled={busy || loading}
            onClick={() => current ? close() : void switchTo(org.tenant_id)}>
            <span aria-hidden="true">{Array.from(org.name.trim())[0]?.toUpperCase()}</span>
            <b>{org.name}</b>{current && <IconCheck aria-hidden="true" />}
          </button>;
        })}
      </div>
      {(busy || (loading && !profile)) && <p role="status">{busy ? 'Đang chuyển…' : 'Đang tải…'}</p>}
      {(failure || error) && <p role="alert">{failure || error}</p>}
      {error && <button type="button" disabled={busy || loading} onClick={reload}><IconRefresh />Tải lại</button>}
      <button type="button" className="wh-org-manage" disabled={busy} onClick={() => { close(); manage(); }}>
        <IconSettings />Quản lý tổ chức
      </button>
    </section>}
  </div>;
}

export function OrganizationSwitcher({ existing = false }: { existing?: boolean }) {
  const identity = useIdentity();
  const { profile, loading, error, reload } = useOrganizations();
  const { busy, failure, switchTo } = useOrganizationSwitch();
  const current = profile?.organizations.find(org => org.tenant_id === identity.principal?.tenant_id);
  const [target, setTarget] = useState(identity.principal?.tenant_id || '');
  useEffect(() => { setTarget(identity.principal?.tenant_id || ''); }, [identity.principal?.tenant_id]);
  if (!identity.config?.organizations_enabled) return null;
  return <section className="ovf-org-selector" aria-label="Chọn tổ chức">
    <div className="ovf-org-selector-heading"><span className="ovf-entry-tenant-icon"><IconHome /></span><div><span>Tổ chức hiện tại</span><strong>{current?.name || identity.principal?.tenant_id || 'Chưa chọn tổ chức'}</strong></div></div>
    <form className="ovf-org-switch-form" onSubmit={event => { event.preventDefault(); void switchTo(target); }}>
      <label htmlFor="org-switch">Không gian tổ chức</label>
      <select id="org-switch" value={target} onChange={event => setTarget(event.target.value)} disabled={busy || loading}>
        <option value="">Chọn tổ chức…</option>
        {profile?.organizations.map(org => <option key={org.tenant_id} value={org.tenant_id} disabled={org.status !== 'active'}>{org.name}{org.status !== 'active' ? ' — Đã ngừng quyền truy cập' : ''}</option>)}
      </select>
      <button className="ovf-entry-button is-secondary" disabled={busy || !target || target === identity.principal?.tenant_id}>{busy ? 'Đang chuyển…' : 'Chuyển tổ chức'}</button>
    </form>
    <div className="ovf-org-links">{!existing && <button type="button" className="ovf-entry-text-button" onClick={() => openStoreTool('/setup')}><IconPlus /> Tạo tổ chức mới</button>}<button type="button" className="ovf-entry-text-button" onClick={reload} disabled={loading}><IconRefresh /> Làm mới</button></div>
    <ErrorNotice message={failure || error} />
  </section>;
}

export function OrganizationSetup() {
  const identity = useIdentity();
  const { profile, loading, error, reload } = useOrganizations();
  const [name, setName] = useState('');
  const [draft, setDisplayName] = useState<string>();
  const displayName = profile?.account_name?.display_name ?? draft ?? profile?.display_name ?? '';
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const request = useRef({ key: '', name: '', displayName: '' });
  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !validNameLength(displayName)) return;
    setBusy(true); setFailure('');
    if (!request.current.key || request.current.name !== name.trim() || request.current.displayName !== displayName.trim()) {
      request.current = { key: window.crypto.randomUUID(), name: name.trim(), displayName: displayName.trim() };
    }
    try {
      const session = await organizationRequest<OrganizationSessionResult>(identity.identityToken, '/api/organizations', {
        method: 'POST', body: JSON.stringify({ name: request.current.name, display_name: request.current.displayName, idempotency_key: request.current.key }),
      });
      await identity.adoptOrganizationSession(session);
      navigate(afterOrganization(session.organization.can_access_workbench), {replace:true});
    } catch (reason) { setFailure(reason instanceof Error ? reason.message : 'Không tạo được tổ chức.'); reload(); }
    finally { setBusy(false); }
  };
  return <OrganizationDialog title="Tổ chức của bạn" busy={busy}>
    <p>Tạo không gian làm việc riêng hoặc tham gia bằng lời mời.</p>
    {profile && <ProfileLine profile={profile} />}
    {loading && <p role="status">Đang tải tổ chức…</p>}
    <ErrorNotice message={failure || error} />
    {!!profile?.organizations.length && <OrganizationSwitcher existing />}
    <div className="org-options">
      <button type="button" aria-pressed="true" onClick={() => document.getElementById('org-name')?.focus()}><IconPlus />Tạo tổ chức mới</button>
      <button type="button" disabled={busy} onClick={() => {
        const target = safeReturnTo(new URLSearchParams(location.search).get('next'));
        navigate('/invite' + (target.startsWith('/app?') ? '?next=' + encodeURIComponent(target) : ''), {replace:true, storeDialog:!!history.state?.storeDialog});
      }}><IconUserGroup />Nhập mã lời mời</button>
    </div>
    <form className="ovf-org-form" onSubmit={event => void create(event)}>
      <label htmlFor="org-name">Tên tổ chức</label>
      <input id="org-name" value={name} onChange={event => setName(event.target.value)} placeholder="Công ty, nhóm hoặc đơn vị của bạn" maxLength={200} required disabled={busy} />
      <label htmlFor="org-owner-name">Tên hiển thị của bạn</label>
      <input id="org-owner-name" autoComplete="name" value={displayName} onChange={event => setDisplayName(event.target.value)} required disabled={busy} readOnly={!!profile?.account_name} />
      {!validNameLength(displayName) && <p role="alert">Tên hiển thị tối đa {DISPLAY_NAME_LIMIT} ký tự.</p>}
      <button className="ovf-entry-button" type="submit" disabled={busy || !name.trim() || !displayName.trim() || !validNameLength(displayName)}>{busy ? 'Đang khởi tạo…' : 'Tạo tổ chức và bắt đầu'}<IconArrowRight /></button>
    </form>
    <p className="org-note"><IconSafe />Bạn sẽ là quản trị viên đầu tiên của tổ chức mới.</p>
    <div className="org-footer">
      <button type="button" disabled={busy} onClick={() => openStoreTool('/account')}>Tài khoản của tôi</button>
      <button type="button" disabled={busy || identity.busy} onClick={() => void identity.signOut()}>Đăng xuất</button>
    </div>
  </OrganizationDialog>;
}

export function InvitationAcceptance() {
  const identity = useIdentity();
  const [token, setToken] = useState(rememberInvitation);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const accept = async (event: React.FormEvent) => {
    event.preventDefault(); if (busy) return;
    const invitation = parseInvitation(token);
    if (!invitation) { setError('Hãy nhập đúng mã hoặc liên kết lời mời của OpenViệt.'); return; }
    setBusy(true); setError('');
    try {
      const session = await organizationRequest<OrganizationSessionResult>(identity.identityToken, '/api/invitations/accept', { method: 'POST', body: JSON.stringify({ invitation_token: invitation }) });
      await identity.adoptOrganizationSession(session); clearInvitation(); setToken('');
      navigate(afterOrganization(session.organization.can_access_workbench), {replace:true});
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không nhận được lời mời.'); }
    finally { setBusy(false); }
  };
  return <OrganizationDialog title="Tham gia tổ chức" busy={busy}>
    <p>Dán mã hoặc liên kết lời mời dành cho tài khoản của bạn.</p>
    <ErrorNotice message={error} />
    <form className="ovf-org-form" onSubmit={event => void accept(event)}>
      <label htmlFor="org-invite-token">Mã lời mời</label><textarea id="org-invite-token" value={token} onChange={event => setToken(event.target.value)} rows={3} spellCheck={false} autoComplete="off" maxLength={512} required disabled={busy} />
      <button className="ovf-entry-button" type="submit" disabled={busy || !token.trim()}>{busy ? 'Đang xác minh lời mời…' : 'Chấp nhận lời mời'}</button>
    </form>
    <p className="org-note">Nếu lời mời không còn hiệu lực, quản trị viên cần tạo lời mời mới. Không gửi mã lời mời cho người khác.</p>
    <button className="ovf-entry-text-button" type="button" disabled={busy} onClick={() => { clearInvitation(); navigate('/setup' + location.search, {replace:true, storeDialog:!!history.state?.storeDialog}); }}>Về các tổ chức của bạn</button>
  </OrganizationDialog>;
}
