import React, { useState } from 'react';
import { IconCode, IconHome, IconPlus, IconSafe, IconUserGroup, IconUser, IconEmail, IconLock, IconExport, IconIdcard, IconCopy, IconDown, IconLaunch } from '@arco-design/web-react/icon';
import { useIdentity } from './identity/IdentityContext';
import { navigate, openStoreTool, safeIdentityUrl } from './identity/navigation';
import { principalHasRole } from './roles';
import { OrganizationDialog, OrganizationSwitcher, ProfileLine, useOrganizations } from './OrganizationExperience';
import { OrganizationDirectory, roleLabels, type DirectoryView } from './OrganizationDirectory';
import { PhotoEditor } from './identity/PhotoEditor';
import { DISPLAY_NAME_LIMIT, validNameLength, ProfileConflict, saveProfile, type AccountName, type IdentityProfile } from './identity/organizations';
import './account.css';

type View = 'profile' | 'organizations' | DirectoryView;

const icons = {profile: IconUser, organizations: IconHome, members: IconUserGroup, invitations: IconEmail, roles: IconSafe};
const describeRoles = (roles: string[]) => roles.map(key => roleLabels[key] || key).join(', ') || 'Chưa có';

function NameEditor({profile, close}: {profile:IdentityProfile; close:(saved?:boolean) => void}) {
  const {identityToken} = useIdentity();
  const {applyName, reload} = useOrganizations();
  const [draft, setDraft] = useState(profile.display_name ?? '');
  const [revision] = useState(profile.account_name?.revision ?? 0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const stale = revision !== (profile.account_name?.revision ?? 0);
  const name = draft.normalize('NFC').trim().replace(/\s+/g, ' ');
  const tooLong = !validNameLength(name);
  const disabled = busy || stale || tooLong || !name || name === profile.account_name?.display_name;
  async function submit(event:React.FormEvent) {
    event.preventDefault();
    if (disabled) return;
    setBusy(true);
    setError('');
    try {
      const saved = await saveProfile<AccountName>(identityToken, '/api/identity/name', {
        method:'POST', body:JSON.stringify({display_name:name, revision}),
      });
      applyName(saved);
      close(true);
    } catch (e) {
      setError(e instanceof TypeError ? 'Không kết nối được với máy chủ. Hãy kiểm tra mạng và thử lại.'
        : e instanceof Error ? e.message : 'Chưa lưu được tên. Hãy thử lại.');
      if (e instanceof ProfileConflict) reload();
    } finally { setBusy(false); }
  }
  return <form className="name-editor" onSubmit={submit}>
    <label htmlFor="account-display-name">Tên hiển thị</label>
    <div>
      <input id="account-display-name" autoFocus autoComplete="name" aria-invalid={tooLong} required
        value={draft} disabled={busy} onChange={e => setDraft(e.target.value)}
        aria-describedby="name-scope" />
      <button type="button" disabled={busy} onClick={() => close()}>Hủy</button>
      <button type="submit" className="ovf-entry-button" disabled={disabled}>{busy ? 'Đang lưu…' : 'Lưu tên'}</button>
    </div>
    <p id="name-scope">Tên này hiển thị trong mọi ứng dụng và tổ chức của bạn.</p>
    {tooLong && <p role="alert">Tên hiển thị tối đa {DISPLAY_NAME_LIMIT} ký tự.</p>}
    {(error || stale) && <p role="alert">{stale ? 'Tên đã thay đổi ở nơi khác. Hãy đóng và mở lại trình sửa tên.' : error}</p>}
  </form>;
}

export function OrganizationAccount({children, initialView}: { children: React.ReactNode; initialView?: 'profile' | 'organizations' }) {
  const [editor, setEditor] = useState<{kind:'photo' | 'name' | 'saved'}>();
  // Only the editor which started a write may dismiss itself on completion.
  const finish = (saved = false) => setEditor(current =>
    current !== editor ? current : saved ? {kind:'saved'} : undefined);
  const identity = useIdentity();
  const { profile, loading, error, reload } = useOrganizations();
  const [selected, select] = useState<View>(() => initialView ??
    (new URLSearchParams(location.search).get('section') === 'organizations' ? 'organizations' : 'profile'));
  const principal = identity.principal;
  const admin = principalHasRole(principal, 'admin') && principal?.can_access_workbench !== false && principal?.user_type !== 'website';
  const tabs: [View, string][] = [['profile', 'Hồ sơ'], ['organizations', 'Tổ chức']];
  if (admin) tabs.push(['members', 'Thành viên'], ['invitations', 'Lời mời'], ['roles', 'Vai trò']);
  const view = tabs.some(([name]) => name === selected) ? selected : 'profile';
  const current = profile?.organizations.find(value => value.tenant_id === principal?.tenant_id);
  const provider = safeIdentityUrl(identity.config?.account_url);
  const recovery = safeIdentityUrl(identity.config?.password_reset_url);
  const inline = document.querySelector('meta[name="openviet-login"][content="inline"]');
  const [copy, setCopy] = useState('');
  React.useEffect(() => {
    if (!copy) return;
    const timer = window.setTimeout(() => setCopy(''), 2500);
    return () => window.clearTimeout(timer);
  }, [copy]);
  const details = React.useRef<HTMLDetailsElement>(null);
  const navigation = <>
    <nav className="org-tabs" aria-label="Quản lý tài khoản">
      {tabs.map(([name, label]) => {
        const Icon = icons[name];
        return <button key={name} type="button" aria-pressed={name === view} onClick={() => { setCopy(''); setEditor(undefined); select(name); }}>
          <Icon aria-hidden="true" />{label}
        </button>;
      })}
    </nav>
    <button type="button" className="account-signout" onClick={() => void identity.signOut()} disabled={identity.busy}>
      <IconExport aria-hidden="true" />Đăng xuất
    </button>
  </>;
  return <OrganizationDialog title="Tài khoản của tôi" navigation={navigation}>
    <div className="account-body" key={view}>
      {loading && <p role="status">Đang tải hồ sơ…</p>}
      {error && <p role="alert">{error} <button type="button" onClick={reload}>Thử lại</button></p>}
      {view === 'profile' ? <>
        {profile && <ProfileLine profile={profile}
          onEdit={() => setEditor(editor?.kind === 'photo' ? undefined : {kind:'photo'})}
          onRename={() => setEditor(editor?.kind === 'name' ? undefined : {kind:'name'})} />}
        {profile && editor?.kind === 'photo' && <PhotoEditor key={profile.subject} avatar={profile.avatar ?? {revision:0, jpeg:null}} close={() => finish()} />}
        {profile && editor?.kind === 'name' && <NameEditor key={profile.subject} profile={profile} close={finish} />}
        {editor?.kind === 'saved' && <p role="status">Đã lưu tên hiển thị.</p>}
        {principal ? <dl className="account-facts">
          <div><dt><IconHome aria-hidden="true" />Tổ chức hiện tại</dt><dd>{current?.name || 'Chưa có tên'}</dd></div>
          <div><dt><IconSafe aria-hidden="true" />Vai trò</dt><dd>{describeRoles(principal.roles)}</dd></div>
        </dl> : <div className="org-bar"><p>Chưa chọn tổ chức làm việc.</p>
          <button className="ovf-entry-button" onClick={() => select('organizations')}><IconHome />Chọn tổ chức</button></div>}
        {(profile || principal) && <section className="account-identity">
          <div>
            <h2><IconIdcard aria-hidden="true" />Danh tính xác thực</h2>
            {profile && <button type="button" className="account-copy" aria-live="polite" onClick={async () => {
              try { await navigator.clipboard.writeText(profile.subject); setCopy('Đã sao chép'); }
              catch {
                if (details.current) details.current.open = true;
                setCopy('Chép thủ công');
              }
            }}><IconCopy aria-hidden="true" />{copy || 'Sao chép mã'}</button>}
          </div>
          {profile && <p>Dùng mã danh tính để nhận lời mời vào tổ chức.</p>}
          <details ref={details}>
            <summary><IconDown aria-hidden="true" />Thông tin chi tiết</summary>
            <dl className="ovf-entry-account-details">
              {profile && <><div><dt>Mã danh tính</dt><dd><code>{profile.subject}</code></dd></div>
                <div><dt>Nhà cung cấp</dt><dd>{profile.issuer}</dd></div></>}
              {principal && <><div><dt>Mã tổ chức</dt><dd><code>{principal.tenant_id}</code></dd></div>
                <div><dt>Mã thành viên</dt><dd><code>{principal.user_id}</code></dd></div>
                <div><dt>Quyền cơ bản</dt><dd>{describeRoles(principal.capability_roles ?? principal.roles)}</dd></div></>}
            </dl>
          </details>
        </section>}
        {children}
        {(inline || recovery || provider || admin) && <div className="account-actions">
          {inline ? <button type="button" onClick={() => openStoreTool('/forgot-password?next=%2Faccount')}><IconLock />Đặt lại mật khẩu</button>
            : recovery && <a href={recovery} target="_blank" rel="noreferrer"><IconLock />Đặt lại mật khẩu</a>}
          {provider && <a href={provider} target="_blank" rel="noreferrer"><IconLaunch />Quản lý tài khoản</a>}
          {admin && <button type="button" onClick={() => navigate('/studio', {replace:true})}><IconCode />Developer Studio</button>}
        </div>}
      </> : view === 'organizations' ? <>
        {profile?.organizations.length ? <OrganizationSwitcher /> :
          <div className="org-bar"><p>Bạn chưa tham gia tổ chức nào.</p>
            <button className="ovf-entry-button" onClick={() => openStoreTool('/setup')}><IconPlus />Tạo tổ chức mới</button></div>}
        <button className="org-action" onClick={() => openStoreTool('/invite')}><IconUserGroup /> Nhập mã lời mời</button>
      </> : admin && <OrganizationDirectory key={view} view={view} organization={current?.name || principal?.tenant_id || ''}
        onRename={() => {select('profile'); setEditor({kind:'name'});}} />}
    </div>
  </OrganizationDialog>;
}
