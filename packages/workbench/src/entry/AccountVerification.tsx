// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from OpenVietGIS 51d946f; provenance: docs/gis-entry-migration.md.
import {useEffect, useRef, useState} from "react";
import {Button, Input} from "@arco-design/web-react";
import type {RauthyClient, LoginMfa} from "../identity/rauthy";
import type {OidcSession} from "../oidc";

export function AccountVerification({lang, mfa, client, onVerified, onCancel}: {
  lang: "vi" | "en"; mfa: LoginMfa; client: RauthyClient; onVerified: (session: OidcSession, signal?: AbortSignal) => void | Promise<void>; onCancel: () => void;
}) {
  const t = (vi: string, en: string) => lang === "vi" ? vi : en;
  const [attempt, setAttempt] = useState("");
  const [otp, setOtp] = useState("");
  const [failure, setFailure] = useState("");
  const [waiting, setWaiting] = useState(false);
  const request = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector<HTMLElement>(attempt ? "input" : "button")?.focus();
  }, [attempt]);

  useEffect(() => () => request.current?.abort(), []);

  async function verify(action: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const task = new AbortController();
    request.current = task;
    setWaiting(true);
    setFailure("");
    try {
      await action(task.signal);
    } catch (reason) {
      if (task.signal.aborted) return;
      const code = reason instanceof Error ? reason.message : "";
      setFailure(code === "205" || code === "206" || code === "406" || code === "additional"
        ? t("Tài khoản cần hoàn tất một bước khác. Hãy liên hệ quản trị OpenViet.",
          "This account needs another step. Contact your OpenViet administrator.")
        : t("Chưa xác minh được tài khoản. Vui lòng thử lại.", "Could not verify this account. Please try again."));
    } finally {
      request.current = null;
      if (!task.signal.aborted) setWaiting(false);
    }
  }

  return <div className="ovf-account-form" ref={root}>
    {waiting && <p role="status">{t("Đang xác minh…", "Verifying…")}</p>}
    {failure && <p role="alert">{failure}</p>}
    {!attempt ? <>
      <p>{t("Chọn cách xác minh tài khoản.", "Choose how to verify your account.")}</p>
      {mfa.passkey && <Button type="primary" disabled={waiting} onClick={() => void verify(async signal => {
        const session = await client.finishLoginPasskey(mfa, signal);
        if (!signal.aborted) await onVerified(session, signal);
      })}>{t("Dùng passkey", "Use a passkey")}</Button>}
      {mfa.otp.map((method, index) => {
        const label = method.kind === "email" ? t("Nhận mã qua email", "Get a code by email")
          : method.kind === "phone" ? t("Nhận mã qua điện thoại", "Get a code by phone")
            : t("Dùng ứng dụng xác thực", "Use an authenticator app");
        return <Button key={method.id} disabled={waiting} onClick={() => void verify(async signal => {
          const code = await client.startLoginOtp(method, mfa, signal);
          if (!signal.aborted) setAttempt(code);
        })}>{mfa.otp.filter(item => item.kind === method.kind).length > 1 ? `${label} (${index + 1})` : label}</Button>;
      })}
    </> : <form className="ovf-account-form" onSubmit={event => {
      event.preventDefault();
      void verify(async signal => {
        const session = await client.finishLoginOtp(attempt, otp.trim(), mfa, signal);
        if (!signal.aborted) await onVerified(session, signal);
      });
    }}>
      <label>{t("Mã xác minh", "Verification code")}
        <Input inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={setOtp}
          required maxLength={12} disabled={waiting} />
      </label>
      <Button type="primary" htmlType="submit" loading={waiting}>{t("Xác minh", "Verify")}</Button>
      <Button disabled={waiting} onClick={() => {setAttempt(""); setOtp(""); setFailure("");}}>
        {t("Chọn phương thức khác", "Choose another method")}
      </Button>
    </form>}
    <Button disabled={waiting} onClick={onCancel}>{t("Quay lại đăng nhập", "Back to sign-in")}</Button>
  </div>;
}
