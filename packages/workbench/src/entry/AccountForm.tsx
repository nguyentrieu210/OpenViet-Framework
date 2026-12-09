// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from OpenVietGIS 51d946f; provenance: docs/gis-entry-migration.md.
import {useEffect, useRef, useState} from "react";
import {Button, Input} from "@arco-design/web-react";
import type {OidcSession} from "../oidc";
import type {RauthyClient, LoginMfa} from "../identity/rauthy";
import {AccountVerification} from "./AccountVerification";

export type AccountMode = "login" | "register" | "reset";

export function AccountForm({mode, lang = "vi", client, onSignedIn}: {
  mode: AccountMode; lang?: "vi" | "en"; client: RauthyClient;
  onSignedIn: (session: OidcSession, signal?: AbortSignal) => Promise<void>;
}) {
  const t = (vi: string, en: string) => lang === "vi" ? vi : en;
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const reset = mode === "reset";
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState<string | null>(null);
  const [openingGoogle, setOpeningGoogle] = useState(false);
  const [error, setError] = useState("");
  const [mfa, setMfa] = useState<LoginMfa | null>(null);
  const mfaFlow = useRef<LoginMfa | null>(null);
  const rememberMfa = (value: LoginMfa) => { mfaFlow.current = value; setMfa(value); };
  const cancelMfa = () => { if (mfaFlow.current) client.cancelLogin(mfaFlow.current); mfaFlow.current = null; setMfa(null); };
  const request = useRef<AbortController | null>(null);
  const passwordProof = useRef<{started: number; controller: AbortController; value: Promise<string | null>} | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector("input")?.focus();
    const lookup = new AbortController();
    void client.googleProvider(lookup.signal).then(id => {
      if (!lookup.signal.aborted) setGoogle(id);
    }).catch(() => {});
    return () => {
      lookup.abort(); request.current?.abort(); passwordProof.current?.controller.abort();
      if (mfaFlow.current) client.cancelLogin(mfaFlow.current);
      mfaFlow.current = null;
    };
  }, [client]);
  useEffect(() => { if (!mfa) form.current?.querySelector("input")?.focus(); }, [mfa]);
  const register = mode === "register";

  function preparePassword() {
    if (register || reset || request.current) return;
    const previous = passwordProof.current;
    // The server's challenge lasts 30 seconds. Leave room for the final request.
    if (previous && performance.now() - previous.started < 20000) return;
    previous?.controller.abort();
    const controller = new AbortController();
    passwordProof.current = {controller, started: performance.now(),
      value: client.preparePasswordProof(controller.signal).catch(() => null)};
  }

  async function submit(method: "email" | "passkey" | "google" = "email") {
    if (request.current) return;
    const task = new AbortController();
    request.current = task;
    setBusy(true);
    setError("");
    const prepared = passwordProof.current;
    passwordProof.current = null;
    const reuse = method === "email" && !register && !reset && prepared && performance.now() - prepared.started < 20000;
    if (!reuse) prepared?.controller.abort();
    const abortPreparation = () => prepared?.controller.abort();
    task.signal.addEventListener("abort", abortPreparation, {once: true});
    try {
      if (method === "google" && google) {
        setOpeningGoogle(true);
        const result = await client.signInGoogle(google, task.signal);
        if (task.signal.aborted) return;
        if ("mfa" in result) { setPassword(""); rememberMfa(result.mfa); }
        else await onSignedIn(result.session, task.signal);
      } else if (register || reset) {
        await client.sendAccountEmail(email.trim(), register ? name.trim() : null, task.signal);
        if (!task.signal.aborted) setSent(true);
      } else {
        const result = await client.signIn(email.trim(), method === "passkey" ? null : password, task.signal,
          reuse ? prepared.value : undefined);
        if (task.signal.aborted) return;
        if ("mfa" in result) {
          setPassword("");
          rememberMfa(result.mfa);
        } else await onSignedIn(result.session, task.signal);
      }
    } catch (reason) {
      if (task.signal.aborted) return;
      const code = reason instanceof Error ? reason.message : "";
      if (code === "429") setError(t("Bạn vừa thử nhiều lần. Vui lòng thử lại sau.", "Too many attempts. Please try again later."));
      else if (code === "popup_blocked") setError(t("Hãy cho phép cửa sổ bật lên để đăng nhập Google.", "Allow pop-ups to continue signing in with Google."));
      else if (code === "google_cancelled") setError(t("Bạn đã hủy đăng nhập Google.", "You cancelled Google sign-in."));
      else if (method === "google" && code === "403") setError(t("Hãy đăng nhập bằng email đã đăng ký. Quản trị viên có thể hỗ trợ liên kết Google.", "Sign in with your registered email. An administrator can help link your Google account."));
      else if (method === "google") setError(t("Chưa mở được đăng nhập Google. Vui lòng thử lại.", "Could not open Google sign-in. Please try again."));
      else if ((reason instanceof DOMException && reason.name === "NotAllowedError") || code === "passkey")
        setError(t("Chưa xác nhận được passkey. Bạn có thể thử lại hoặc dùng mật khẩu.", "Passkey verification was not completed. Retry or use your password."));
      else if (!register && !reset && (code === "401" || code === "403" || code === "400"))
        setError(t("Đăng nhập chưa thành công. Kiểm tra email và mật khẩu, hoặc dùng passkey.", "Sign-in failed. Check your email and password, or use a passkey."));
      else if (code === "additional" || code === "205" || code === "206" || code === "406")
        setError(t("Tài khoản cần hoàn tất một bước khác. Hãy liên hệ quản trị OpenViet.",
          "This account needs another step. Contact your OpenViet administrator."));
      else setError(t("Chưa hoàn tất yêu cầu. Kiểm tra thông tin và thử lại.", "The request could not be completed. Check your details and retry."));
    } finally {
      task.signal.removeEventListener("abort", abortPreparation);
      prepared?.controller.abort();
      request.current = null;
      if (!task.signal.aborted) {setBusy(false); setOpeningGoogle(false);}
    }
  }

  if (mfa) return <AccountVerification client={client} mfa={mfa} lang={lang} onVerified={onSignedIn} onCancel={cancelMfa} />;

  if (sent) return <div className="ovf-account-form" role="status">
    <strong>{t("Kiểm tra email của bạn", "Check your email")}</strong>
    <p>{register
      ? t("Mở liên kết trong thư để xác minh địa chỉ và thiết lập tài khoản.", "Open the email link to verify your address and set up your account.")
      : t("Nếu địa chỉ này có tài khoản, bạn sẽ nhận được hướng dẫn đặt lại mật khẩu.", "If this address has an account, you’ll receive password reset instructions.")}</p>
    <span>{email.trim()}</span>
  </div>;

  return <form className="ovf-account-form" ref={form} onSubmit={event => {event.preventDefault(); void submit();}}>
    {register && <label>{t("Tên của bạn", "Your name")}
      <Input name="given_name" autoComplete="given-name" required maxLength={64} disabled={busy} value={name} onChange={setName} />
    </label>}
    <label>Email<Input name="email" type="email" autoComplete={register || reset ? "email" : "username"} required maxLength={254} disabled={busy}
      value={email} onChange={value => {setEmail(value); preparePassword();}} /></label>
    {!register && !reset && <label>{t("Mật khẩu", "Password")}
      <Input.Password name="password" autoComplete="current-password" required disabled={busy} value={password}
        onFocus={preparePassword} onChange={value => {setPassword(value); preparePassword();}} />
    </label>}
    {register && <small>{t("Bạn sẽ nhận được thư xác minh để thiết lập mật khẩu hoặc passkey.", "We’ll email you a link to set up a password or passkey.")}</small>}
    {error && <div role="alert">{error}</div>}
    <Button htmlType="submit" type="primary" size="large" long loading={busy && !openingGoogle} disabled={openingGoogle}>
      {register ? t("Tạo tài khoản", "Create account") : reset ? t("Gửi liên kết đặt lại", "Send reset link") : t("Đăng nhập", "Sign in")}
    </Button>
    {!reset && google && <Button htmlType="button" size="large" long disabled={busy} loading={openingGoogle}
      onClick={() => void submit("google")}>{t("Tiếp tục với Google", "Continue with Google")}</Button>}
    {openingGoogle && <Button htmlType="button" onClick={() => {
      request.current?.abort(); setOpeningGoogle(false); setBusy(false);
    }}>{t("Hủy đăng nhập Google", "Cancel Google sign-in")}</Button>}
    {!register && !reset && <Button htmlType="button" disabled={busy} onClick={() => void submit("passkey")}>{t("Dùng passkey", "Use a passkey")}</Button>}
  </form>;
}
