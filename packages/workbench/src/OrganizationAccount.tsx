import React, { useState } from 'react';
import { IconCode, IconHome, IconPlus, IconSafe, IconUserGroup } from '@arco-design/web-react/icon';
import { useIdentity } from './identity/IdentityContext';
import { navigate, openStoreTool, safeIdentityUrl } from './identity/navigation';
import { principalHasRole } from './roles';
import { OrganizationDialog, OrganizationSwitcher, ProfileLine, useOrganizations } from './OrganizationExperience';
import { OrganizationDirectory, roleLabels, type DirectoryView } from './OrganizationDirectory';

type View = 'profile' | 'organizations' | DirectoryView;

export function OrganizationAccount({children, initialView}: { children: React.ReactNode; initialView?: 'profile' | 'organizations' }) {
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
  return <OrganizationDialog title="Tài khoản của tôi" wide>
    {profile && <ProfileLine profile={profile} />}
    {loading && <p role="status">Đang tải hồ sơ…</p>}
    {error && <p role="alert">{error} <button type="button" onClick={reload}>Thử lại</button></p>}
    <nav className="org-tabs" aria-label="Quản lý tài khoản">
      {tabs.map(([name, label]) => <button key={name} type="button" aria-pressed={name === view}
        onClick={() => select(name)}>{label}</button>)}
    </nav>
    {view === 'profile' ? <>
      {principal ? <dl className="ovf-entry-account-details org-details">
        <div><dt>Tổ chức hiện tại</dt><dd>{current?.name} <code>{principal.tenant_id}</code></dd></div>
        <div><dt>Vai trò</dt><dd>{principal.roles.map(key => roleLabels[key] || key).join(', ')}</dd></div>
        <div><dt>Quyền cơ bản</dt><dd>{(principal.capability_roles ?? principal.roles).map(key => roleLabels[key] || key).join(', ')}</dd></div>
        <div><dt>Mã thành viên</dt><dd>{principal.user_id}</dd></div>
      </dl> : <div className="org-bar"><p>Chưa chọn tổ chức làm việc.</p>
        <button className="ovf-entry-button" onClick={() => select('organizations')}><IconHome />Chọn tổ chức</button></div>}
      {profile && <section className="org-verification">
        <h2><IconSafe /> Danh tính xác thực</h2>
        <p className="org-note">Dùng mã này khi quản trị viên mời bạn bằng mã danh tính.</p>
        <div className="org-bar"><code>{profile.subject}</code>
          <button type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(profile.subject); setCopy('Đã sao chép'); }
            catch { setCopy('Chọn mã để sao chép thủ công'); }
          }}>{copy || 'Sao chép mã'}</button>
        </div>
        <small>{profile.issuer}</small>
      </section>}
      {children}
      <div className="org-footer">
        {admin && <button type="button" onClick={() => navigate('/studio', {replace:true})}><IconCode /> Developer Studio</button>}
        {provider && <a href={provider} target="_blank" rel="noreferrer">Quản lý tài khoản</a>}
        {inline ? <button onClick={() => openStoreTool('/forgot-password?next=%2Faccount')}>Đặt lại mật khẩu</button>
          : recovery && <a href={recovery} target="_blank" rel="noreferrer">Đặt lại mật khẩu</a>}
        <button type="button" onClick={() => void identity.signOut()} disabled={identity.busy}>Đăng xuất</button>
      </div>
    </> : view === 'organizations' ? <>
      {profile?.organizations.length ? <OrganizationSwitcher /> :
        <div className="org-bar"><p>Bạn chưa tham gia tổ chức nào.</p>
          <button className="ovf-entry-button" onClick={() => openStoreTool('/setup')}><IconPlus />Tạo tổ chức mới</button></div>}
      <button className="org-action" onClick={() => openStoreTool('/invite')}><IconUserGroup /> Nhập mã lời mời</button>
    </> : admin && <OrganizationDirectory key={view} view={view} organization={current?.name || principal?.tenant_id || ''} />}
  </OrganizationDialog>;
}
