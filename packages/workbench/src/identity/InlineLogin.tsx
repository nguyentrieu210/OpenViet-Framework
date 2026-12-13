import { useEffect, useRef, useState, type FormEvent } from 'react';
import { IconArrowRight, IconEmail, IconEye, IconEyeInvisible, IconLock } from '@arco-design/web-react/icon';
import { prepareInlineLogin, completeInlineLogin, clearOidcTransaction } from '../oidc';
import { useIdentity } from './IdentityContext';

const errors: Record<string, string> = {
  invalid: 'Email hoặc mật khẩu chưa đúng. Vui lòng thử lại.',
  otp: 'Mã không hợp lệ hoặc đã hết hạn. Hãy đăng nhập lại.',
  retry: 'Vui lòng đợi một lúc trước khi đăng nhập lại.',
  mfa: 'Tài khoản yêu cầu khóa bảo mật chưa được hỗ trợ tại đây. Hãy liên hệ quản trị viên.',
  account: 'Tài khoản cần cập nhật thông tin hoặc xác nhận điều khoản trước khi đăng nhập.',
  unavailable: 'Chưa kết nối được với OpenViệt ID. Vui lòng thử lại.',
};

type Challenge = {ticket: string; kind: string};
async function send(action: string, payload: object, signal: AbortSignal) {
  const response = await fetch('/__ovf/id/' + action, {
    method:'POST', redirect:'error', cache:'no-store', credentials:'omit', signal,
    headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(errors[data.error] || errors.unavailable);
  return data;
}

function proof(challenge: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./proof.worker.js', import.meta.url), {type:'module'});
    const finish = (answer?: string) => {
      signal.removeEventListener('abort', cancel);
      worker.terminate();
      if (answer) resolve(answer);
      else reject(new Error(errors.unavailable));
    };
    const cancel = () => finish();
    worker.onmessage = event => finish(event.data);
    worker.onerror = cancel;
    signal.addEventListener('abort', cancel, {once:true});
    worker.postMessage(challenge);
  });
}

export function InlineLogin({returnTo}: {returnTo:string}) {
  const { config, acceptLogin, clearError } = useIdentity();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [second, setSecond] = useState<Challenge>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => {
    active.current?.abort();
    clearOidcTransaction();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!config || active.current) return;
    const form = event.currentTarget;
    const controller = new AbortController();
    active.current = controller;
    const signal = controller.signal;
    const timeout = window.setTimeout(() => controller.abort(), 45000);
    setBusy(true);
    clearError();
    setError('');
    try {
      let result;
      if (second) {
        result = await send('otp', {ticket:second.ticket, otp:form.otp.value.trim()}, signal);
      } else {
        const {challenge} = await send('challenge', {}, signal);
        const pow = await proof(challenge, signal);
        const authorization = await prepareInlineLogin(config, returnTo);
        const password = form.elements.namedItem('password') as HTMLInputElement;
        const email = form.elements.namedItem('email') as HTMLInputElement;
        result = await send('login', {...authorization, pow, email:email.value.trim(), password:password.value}, signal);
        password.value = '';
        setVisible(false);
        if (result.ticket) { setSecond({ticket:result.ticket,kind:result.kind}); return; }
      }
      signal.throwIfAborted();
      if (!result.query) throw new Error(errors.unavailable);
      const session = await completeInlineLogin(config, result.query);
      if (!signal.aborted) await acceptLogin(session, signal);
    } catch (reason) {
      clearOidcTransaction();
      setSecond(undefined);
      setVisible(false);
      setError(signal.aborted ? 'Đăng nhập quá thời gian. Vui lòng thử lại.'
        : reason instanceof Error && !(reason instanceof TypeError) ? reason.message : errors.unavailable);
    } finally {
      window.clearTimeout(timeout);
      active.current = null;
      setBusy(false);
    }
  }
  return <form className="ovf-entry-auth-form ovf-inline-login" onSubmit={submit} method="post" aria-busy={busy}>
    <label htmlFor="ovf-login-email">Email</label>
    <div className="ovf-email-input"><IconEmail aria-hidden="true" />
      <input id="ovf-login-email" name="email" type="email" autoComplete="username" required maxLength={254}
        placeholder="ban@congty.vn" readOnly={busy || !!second} />
    </div>
    {second ? <>
      <label htmlFor="ovf-login-otp">{second.kind === 'time' ? 'Mã từ ứng dụng xác thực' : second.kind === 'email' ? 'Mã gửi qua email' : 'Mã xác thực'}</label>
      <div className="ovf-email-input"><IconLock aria-hidden="true" />
        <input id="ovf-login-otp" name="otp" autoComplete="one-time-code" autoFocus inputMode="numeric"
          pattern="[0-9]{4,10}" required readOnly={busy} maxLength={10} />
      </div>
    </> : <>
      <label htmlFor="ovf-login-password">Mật khẩu</label>
      <div className="ovf-email-input"><IconLock aria-hidden="true" />
        <input id="ovf-login-password" name="password" type={visible ? 'text' : 'password'} readOnly={busy}
          autoComplete="current-password" required maxLength={1024} placeholder="Nhập mật khẩu" />
        <button type="button" className="ovf-password-eye" aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          onClick={() => setVisible(v => !v)}>{visible ? <IconEyeInvisible /> : <IconEye />}</button>
      </div>
    </>}
    {error && <p className="ovf-login-error" role="alert">{error}</p>}
    <button type="submit" className="ovf-entry-button" disabled={busy}>
      {busy ? 'Đang xác thực…' : second ? 'Xác nhận' : 'Đăng nhập'}<IconArrowRight aria-hidden="true" />
    </button>
    {second && <button type="button" className="ovf-entry-button is-secondary" disabled={busy}
      onClick={() => {clearOidcTransaction();setSecond(undefined);}}>Quay lại</button>}
  </form>;
}
