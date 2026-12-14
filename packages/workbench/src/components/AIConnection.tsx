import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { IconSettings, IconClose, IconSafe } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { aiRequest, connectionStatus, trustedEndpoint, type Connection, type Source } from '../aiClient';

const labels = { organization: 'Tổ chức · OpenViet ID', personal: 'Khóa cá nhân' };
type Action = 'GET' | 'PUT' | 'DELETE' | 'check';
function useSession() {
  const { authToken } = useWorkbench();
  const [status, update] = useState<Connection>();
  const [source, choose] = useState<Source | 'local'>('local');
  const [busy, setBusy] = useState<Action>();
  const [notice, report] = useState('');
  const [loaded, setLoaded] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  async function run(action: Action, field?: HTMLInputElement | null, target?: Source) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(action);
    report('');
    try {
      if (action === 'check') {
        const result = await aiRequest(authToken, 'check', 'POST', controller.signal, { source: target });
        if ((result as { ok: boolean })?.ok !== true || !target) throw new Error();
        report('Kiểm tra thành công · ' + labels[target]);
      } else {
        const response = aiRequest(authToken, 'connection', action, controller.signal,
          action === 'PUT' ? { api_key: field?.value.trim() } : undefined);
        if (field) field.value = '';
        const next = connectionStatus(await response);
        if ((action === 'PUT' && !next.personal) || (action === 'DELETE' && next.personal)) throw new Error();
        update(next);
        if (action === 'DELETE') {
          if (source === 'personal') choose('local');
          report('Đã ngắt kết nối cá nhân.');
        }
        if (action === 'PUT') report('Đã kết nối khóa cá nhân.');
      }
    } catch {
      if (controller.signal.aborted) return;
      if (action === 'GET') update(undefined);
      report(action === 'GET' ? 'Máy chủ chưa cung cấp trạng thái OpenAI. Bạn vẫn dùng được lệnh trên thiết bị.' :
        action === 'DELETE' ? 'Chưa xác nhận được việc ngắt kết nối. Hãy tải lại trạng thái.' :
        'Không xác minh được kết nối. Hãy kiểm tra quyền, khóa và cấu hình máy chủ.');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(undefined);
        if (!controller.signal.aborted) setLoaded(true);
      }
    }
  }
  return { source, choose, status, run, loaded, busy, notice };
}
const Session = createContext<ReturnType<typeof useSession> | null>(null);
export function AIConnectionProvider({ children }: React.PropsWithChildren) {
  return <Session.Provider value={useSession()}>{children}</Session.Provider>;
}
export function useAIConnection() {
  return useContext(Session)!;
}

export function ConnectionBar({ table = false, locked = false, cloud=false }: { table?: boolean; locked?: boolean; cloud?:boolean }) {
  const { status, run, loaded, busy, notice, source, choose } = useAIConnection();
  const [open, show] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const endpoint = trustedEndpoint();
  useEffect(() => { if (!loaded && !busy) void run('GET'); }, [loaded, busy, run]);
  const connected = status?.personal || status?.organization;
  const available = source === 'local' || status?.[source];
  return <div className="ovf-ai-connection" inert={locked}>
    <div className="ovf-ai-strip">
      <IconSafe />
      {table && (connected || source !== 'local') ?
        <select aria-label="Nguồn xử lý" value={source} onChange={e => choose(e.target.value as Source | 'local')} disabled={!!busy}>
          <option value="local">{cloud?'OpenViệt Cloud':'Trên thiết bị'}</option>
          {(['organization', 'personal'] as const).map(s => <option key={s} value={s} disabled={!status?.[s]}>
            OpenAI · {labels[s]}</option>)}
        </select> :
        <span>{cloud?'OpenViệt Cloud':table ? 'Trên thiết bị' : 'Ảnh và bảng'}</span>}
      <Button size="small" type="text" icon={open ? <IconClose /> : <IconSettings />} aria-expanded={open}
        aria-label="Kết nối AI" onClick={() => show(!open)}>{open ? 'Đóng' : cloud?'Tùy chọn':connected ? 'Quản lý' : 'Kết nối AI'}</Button>
    </div>
    {open && <section aria-label="Cài đặt kết nối AI" className="ovf-ai-settings">
      <strong>OpenAI{status && ' · ' + status.model}</strong>
      <small>{endpoint ? 'Máy chủ OpenViet · ' + endpoint : 'Cần kết nối HTTPS để sử dụng OpenAI.'}</small>
      {status && <>
        {(['organization', 'personal'] as const).map(s => <div key={s} className="ovf-ai-account">
          <span>{labels[s]}<small>{status[s] ? 'Đã cấu hình' : s === 'organization' ? 'Chưa được cấp' : 'Chưa kết nối'}</small></span>
          {status[s] && <Button size="small" disabled={!!busy} onClick={() => run('check', null, s)}>Kiểm tra</Button>}
          {s === 'personal' && status.personal && <Button size="small" disabled={!!busy} onClick={() => run('DELETE')}>Ngắt kết nối</Button>}
        </div>)}
        {status.can_connect && !status.personal && endpoint && <div className="ovf-ai-key">
          <label>API key OpenAI cá nhân
            <input className="control" type="password" autoComplete="off" spellCheck={false} autoCapitalize="none"
              disabled={!!busy} ref={field} placeholder="Nhập khóa vào đây" onKeyDown={e => {
                e.stopPropagation();
                if (e.key === 'Enter') { e.preventDefault(); if (field.current?.value.trim()) void run('PUT', field.current); }
              }} />
          </label>
          <small>Khóa được gửi tới máy chủ OpenViet để kiểm tra và lưu mã hóa. Chi phí sử dụng tính vào tài khoản OpenAI cá nhân.</small>
          <Button type="primary" size="small" disabled={!!busy} onClick={() => {
            if (field.current?.value.trim()) void run('PUT', field.current);
            else field.current?.focus();
          }}>Kiểm tra và kết nối</Button>
        </div>}
        <small>Với OpenViet ID, tổ chức cấp quyền và chi trả phí OpenAI. Chọn nguồn trong Trợ lý bảng trước khi gửi.</small>
      </>}
      <small role="status">{busy ? 'Đang liên hệ máy chủ…' : notice}</small>
      <Button type="text" size="small" disabled={!!busy} onClick={() => run('GET')}>Tải lại trạng thái</Button>
    </section>}
    {!available && <small role="alert">Nguồn đã chọn không khả dụng. Hãy chọn lại nguồn xử lý.</small>}
  </div>;
}
