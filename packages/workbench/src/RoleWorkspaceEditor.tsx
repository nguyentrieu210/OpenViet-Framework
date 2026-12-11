import React from 'react';
import { useRoleCatalog } from './roles';
import type { RegisteredDocType } from './types';
import type { WorkspaceShortcut } from './websiteContent';

function targetKey(target: WorkspaceShortcut): string {
  return `${target.app}/${target.doctype}`;
}

export function RoleWorkspaceEditor({ token, doctypes, roles, shortcuts, onRoles, onShortcuts }: {
  token: string;
  doctypes: RegisteredDocType[];
  roles: string[];
  shortcuts: WorkspaceShortcut[];
  onRoles: (roles: string[]) => void;
  onShortcuts: (shortcuts: WorkspaceShortcut[]) => void;
}) {
  const catalog = useRoleCatalog(token);
  const listedRoles = catalog.roles.filter(role => role.enabled);
  const available = doctypes.filter(doc => !doc.is_child);
  const currentTargets = new Set(shortcuts.map(targetKey));

  function moveShortcut(index: number, step: number) {
    const reordered = [...shortcuts];
    [reordered[index], reordered[index + step]] = [reordered[index + step], reordered[index]];
    onShortcuts(reordered);
  }

  return <>
    <fieldset>
      <legend>Vai trò được thấy không gian</legend>
      {catalog.error && <p className="ovf-site-error" role="alert">{catalog.error}</p>}
      <div className="ovf-site-check-grid">
        {listedRoles.map(role => <label key={role.name}>
          <input type="checkbox" checked={roles.includes(role.name)} onChange={event => onRoles(event.target.checked
            ? [...roles, role.name] : roles.filter(name => name !== role.name))} />{role.label}
        </label>)}
        {roles.filter(name => !listedRoles.some(role => role.name === name)).map(name => <label key={name}>
          <input type="checkbox" checked onChange={() => onRoles(roles.filter(role => role !== name))} />{name} (không khả dụng)
        </label>)}
      </div>
    </fieldset>
    <fieldset>
      <legend>Thứ tự lối tắt</legend>
      <label className="ovf-site-field">Thêm lối tắt đến loại dữ liệu
        <select value="" disabled={shortcuts.length >= 16} onChange={event => {
          const doc = available.find(item => `${item.app}/${item.name}` === event.target.value);
          if (doc) onShortcuts([...shortcuts, { app: doc.app, doctype: doc.name }]);
        }}>
          <option value="">Chọn loại dữ liệu…</option>
          {available.filter(doc => !currentTargets.has(`${doc.app}/${doc.name}`)).map(doc =>
            <option key={`${doc.app}/${doc.name}`} value={`${doc.app}/${doc.name}`}>{doc.label} ({doc.app}.{doc.name})</option>)}
        </select>
      </label>
      <ol>{shortcuts.map((shortcut, index) => {
        const label = available.find(doc => doc.app === shortcut.app && doc.name === shortcut.doctype)?.label ?? targetKey(shortcut);
        return <li key={targetKey(shortcut)}>
          <div className="ovf-site-toolbar">
            <span>{label}</span>
            <button type="button" disabled={index === 0} aria-label={'Đưa lên ' + label} onClick={() => moveShortcut(index, -1)}>↑</button>
            <button type="button" disabled={index === shortcuts.length - 1} aria-label={'Đưa xuống ' + label} onClick={() => moveShortcut(index, 1)}>↓</button>
            <button type="button" aria-label={'Bỏ lối tắt ' + label} onClick={() => onShortcuts(shortcuts.filter((_, position) => position !== index))}>Bỏ</button>
          </div>
        </li>;
      })}</ol>
    </fieldset>
  </>;
}
