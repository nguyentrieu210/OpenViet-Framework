import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { IconArrowRight, IconEmail, IconEye, IconEyeInvisible, IconLock, IconUser } from '@arco-design/web-react/icon';
import { IdentityError, proof, send } from './accountApi';
import { GoogleEntry } from './InlineLogin';
import { useIdentity } from './IdentityContext';
import { navigate } from './navigation';

type PasswordPolicy = {
  length_min: number; length_max: number; include_lower_case?: number; include_upper_case?: number;
  include_digits?: number; include_special?: number; not_recently_used?: number;
};
type Reset = {ticket: string; policy: PasswordPolicy};

function policyText(policy: PasswordPolicy) {
  const parts = [
    [policy.include_lower_case, 'chữ thường'], [policy.include_upper_case, 'chữ hoa'],
    [policy.include_digits, 'chữ số'], [policy.include_special, 'ký tự đặc biệt'],
  ].filter(([n]) => Number(n) > 0).map(([n,label]) => n + ' ' + label);
  return 'Dùng ' + policy.length_min + '–' + policy.length_max + ' ký tự' +
    (parts.length ? ', có ít nhất ' + parts.join(', ') : '') + '.';
}

function NewPassword({name, label}: {name:string; label:string}) {
  const [visible, setVisible] = useState(false);
  return <>
    <label htmlFor={name}>{label}</label>
    <div className="ovf-email-input"><IconLock aria-hidden="true" />
      <input id={name} name={name} type={visible ? 'text' : 'password'} autoComplete="new-password"
        maxLength={1024} required aria-describedby="ovf-password-policy" />
      <button type="button" className="ovf-password-eye" aria-label={(visible ? 'Ẩn ' : 'Hiện ') + label.toLowerCase()}
        onClick={() => setVisible(v => !v)}>{visible ? <IconEyeInvisible /> : <IconEye />}</button>
    </div>
  </>;
}

function emailLink() {
  const fields = new URLSearchParams(location.hash.slice(1));
  const user = fields.get('user'), token = fields.get('token');
  return fields.getAll('user').length === 1 && fields.getAll('token').length === 1 &&
    user && /^[\w-]{1,64}$/.test(user) && token && /^[a-zA-Z0-9]{64}$/.test(token) ? {user, token} : null;
}

export function InlineAccount({path, returnTo}: {path:string; returnTo:string}) {
  const identity = useIdentity();
  const signup = path === '/signup';
  const verify = path === '/verify-email';
  const [link, setLink] = useState(() => verify ? emailLink() : null);
  const [reset, setReset] = useState<Reset>();
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState<boolean>();
  const [attempt, setAttempt] = useState(0);
  const active = useRef<AbortController | null>(null);
  const next = '?next=' + encodeURIComponent(returnTo);
  const login = () => navigate('/login' + next, {replace:true});
  const expired = verify && !link && !reset && !done;
  const title = done ? 'Đã đặt mật khẩu' : sentTo ? 'Kiểm tra email' : expired ? 'Cần liên kết mới'
    : reset ? 'Đặt mật khẩu' : verify ? 'Xác nhận email' : signup ? 'Tạo tài khoản' : 'Quên mật khẩu?';
  useLayoutEffect(() => {
    if (verify && location.hash) history.replaceState(history.state, '', location.pathname + location.search);
  }, [verify]);
  useEffect(() => {
    const controller = new AbortController();
    if (!verify) {
      setError('');
      setEnabled(undefined);
      void send('account-status', {}, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]))
        .then(data => { if (!controller.signal.aborted) setEnabled((signup ? data.registration : data.recovery) === true); })
        .catch(() => { if (!controller.signal.aborted) setError('Không kiểm tra được dịch vụ email.'); });
    }
    return () => { controller.abort(); active.current?.abort(); };
  }, [verify, signup, attempt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || identity.busy || (!verify && !enabled)) return;
    const form = event.currentTarget;
    const value = (name:string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    const controller = new AbortController();
    active.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]);
    setError('');
    setBusy(true);
    try {
      if (reset) {
        const password = value('new-password');
        if (password !== value('repeat-password')) { setError('Hai mật khẩu chưa khớp.'); return; }
        const length = Array.from(password).length;
        if (length < reset.policy.length_min || length > reset.policy.length_max) {
          setError('Hãy kiểm tra độ dài mật khẩu.'); return;
        }
        const result = await send('set-password', {ticket:reset.ticket, password}, signal);
        if (!result.updated) throw new IdentityError('unavailable');
        form.reset();
        setReset(undefined);
        setDone(true);
      } else if (link) {
        const result = await send('verify-link', link, signal);
        if (!result.ticket || !result.policy) throw new IdentityError('link');
        setLink(null);
        setReset(result);
      } else if (!verify) {
        const email = value('email').trim();
        const name = signup ? {givenName:value('given').trim(), familyName:value('family').trim()} : {};
        const challenge = await send('challenge', {}, signal);
        const pow = await proof(challenge.challenge, signal);
        const result = await send(signup ? 'register' : 'recover', {email, ...name, pow}, signal);
        if (!result.accepted) throw new IdentityError('unavailable');
        setSentTo(email);
      }
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof IdentityError && reason.code === 'link') {
        setLink(null); setReset(undefined);
      } else setError(reason instanceof IdentityError ? reason.message : 'Chưa thể kết nối. Vui lòng thử lại.');
    } finally {
      active.current = null;
      setBusy(false);
    }
  }

  const disabled = enabled === false && !verify;
  return <div className="ovf-account-flow">
    <h1 id="ovf-auth-title" data-initial-focus tabIndex={-1} aria-live="polite">{title}</h1>
    {done ? <p role="status">Bạn có thể đăng nhập bằng mật khẩu mới.</p>
    : expired ? <>
      <p>Liên kết không hợp lệ, đã hết hạn hoặc đã được sử dụng.</p>
      <button type="button" className="ovf-entry-button" onClick={() => navigate('/forgot-password' + next,{replace:true})}>Yêu cầu liên kết mới</button>
    </> : sentTo ? <>
      <p role="status">{signup ? 'Kiểm tra hộp thư ' : 'Nếu tài khoản tồn tại, hướng dẫn đặt lại mật khẩu sẽ được gửi tới '}
        <strong>{sentTo}</strong>.</p>
      <p>Hãy mở liên kết trong email để đặt mật khẩu. Kiểm tra cả thư rác nếu chưa nhận được thư.</p>
      <button type="button" className="ovf-entry-text-link" onClick={() => setSentTo('')}>Nhập lại địa chỉ email</button>
    </> : <>
      <p id={reset ? 'ovf-password-policy' : undefined}>{reset ? policyText(reset.policy) : verify
        ? 'Tiếp tục để kiểm tra liên kết và đặt mật khẩu OpenViệt ID.'
        : signup ? 'Xác nhận email rồi đặt mật khẩu để hoàn tất đăng ký.'
        : 'Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu.'}</p>
      <form className="ovf-entry-auth-form ovf-inline-login" method="post" onSubmit={submit} aria-busy={busy}>
        {reset ? <>
          <NewPassword name="new-password" label="Mật khẩu mới" />
          <NewPassword name="repeat-password" label="Nhập lại mật khẩu" />
        </> : !verify && <>
          {signup && <div className="ovf-name-pair">
            <div><label htmlFor="ovf-family">Họ và tên đệm</label><div className="ovf-email-input"><IconUser aria-hidden="true" />
              <input id="ovf-family" name="family" autoComplete="family-name" required maxLength={32} placeholder="Nguyễn Văn" readOnly={busy} /></div></div>
            <div><label htmlFor="ovf-given">Tên</label><div className="ovf-email-input"><IconUser aria-hidden="true" />
              <input id="ovf-given" name="given" autoComplete="given-name" required maxLength={32} placeholder="An" readOnly={busy} /></div></div>
          </div>}
          <label htmlFor="ovf-account-email">Email</label>
          <div className="ovf-email-input"><IconEmail aria-hidden="true" />
            <input id="ovf-account-email" name="email" type="email" required autoComplete="email" maxLength={254}
              placeholder="ban@congty.vn" readOnly={busy} /></div>
          {disabled && <p role="status" className="ovf-account-status">{new IdentityError(signup ? 'registrationOff' : 'recoveryOff').message}</p>}
        </>}
        {error && <p className="ovf-login-error" role="alert">{error}</p>}
        {error && !verify && enabled === undefined
          ? <button type="button" className="ovf-entry-button" onClick={() => setAttempt(n => n+1)}>Thử lại</button>
          : <button type="submit" className="ovf-entry-button" disabled={busy || identity.busy || (!verify && !enabled)}>
            {busy ? 'Đang xử lý…' : reset ? 'Lưu mật khẩu' : verify ? 'Tiếp tục' : signup ? 'Gửi email xác nhận' : 'Gửi liên kết đặt lại mật khẩu'}
            <IconArrowRight aria-hidden="true" />
          </button>}
        {signup && <GoogleEntry returnTo={returnTo} signup disabled={busy} />}
        {signup && identity.error && <p className="ovf-login-error" role="alert">{identity.error}</p>}
      </form>
    </>}
    <button type="button" className={done ? 'ovf-entry-button' : 'ovf-entry-text-link'} onClick={login}>
      {done ? 'Đăng nhập' : 'Quay lại đăng nhập'}
    </button>
  </div>;
}
