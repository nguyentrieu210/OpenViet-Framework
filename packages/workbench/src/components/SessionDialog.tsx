import React, { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, Tag } from '@arco-design/web-react';
import type { AuthConfig, PrincipalInfo } from '../types';

interface SessionDialogProps {
  open: boolean;
  onClose: () => void;
  documentsEnabled: boolean;
  storageBackend: string;
  authConfig?: AuthConfig | null;
  apiBaseUrl?: string;
  currentToken: string;
  principal: PrincipalInfo | null;
  authError: string;
  onApplyToken: (token: string) => void;
  onClearToken: () => void;
  onStartOidcLogin?: () => void;
  onChangeApiBaseUrl?: (nextUrl: string) => void;
}

export function SessionDialog({
  open,
  onClose,
  documentsEnabled,
  storageBackend,
  authConfig,
  apiBaseUrl = '',
  currentToken,
  principal,
  authError,
  onApplyToken,
  onClearToken,
  onStartOidcLogin,
  onChangeApiBaseUrl,
}: SessionDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const inputId = useId();
  const apiUrlInputId = useId();
  const [draftToken, setDraftToken] = useState(currentToken);
  const [draftApiUrl, setDraftApiUrl] = useState(apiBaseUrl);
  const [probeStatus, setProbeStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [probing, setProbing] = useState(false);

  async function handleTestConnection() {
    setProbing(true);
    setProbeStatus(null);
    const base = draftApiUrl.trim().replace(/\/+$/, '');
    const target = base ? `${base}/api/health` : '/api/health';
    try {
      const res = await fetch(target);
      const body = (await res.json()) as {
        status?: string;
        mode?: string;
        storage_backend?: string;
        auth_mode?: string;
        platform?: string;
      };
      if (!res.ok) {
        setProbeStatus({ ok: false, text: `HTTP ${res.status} từ ${target}` });
      } else {
        setProbeStatus({
          ok: true,
          text: `Kết nối OK (${body.platform ?? 'OVF'} · ${body.mode ?? 'dev'} · DB: ${body.storage_backend ?? 'unknown'} · Auth: ${body.auth_mode ?? 'unknown'})`,
        });
      }
    } catch (err) {
      setProbeStatus({
        ok: false,
        text: `Không kết nối được ${target}: ${String(err)}`,
      });
    } finally {
      setProbing(false);
    }
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setDraftToken(currentToken);
      setDraftApiUrl(apiBaseUrl);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, currentToken, apiBaseUrl]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleaned = draftToken.trim().replace(/^Bearer\s+/i, '');
    onApplyToken(cleaned);
  }

  return (
    <dialog
      ref={dialogRef}
      className="command-dialog session-dialog"
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = '';
        }
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="command-dialog-header">
        <h1 id={titleId} className="command-dialog-title">
          Phiên xác thực (Bearer JWT)
        </h1>
        <button
          type="button"
          className="command-close-btn"
          onClick={() => dialogRef.current?.close()}
        >
          Đóng (Esc)
        </button>
      </div>

      <div className="session-dialog-body">
        {!documentsEnabled && (
          <Alert
            type="warning"
            className="panel-alert"
            title="Document Engine chưa bật trên máy chủ"
            content="Cấu hình OVF_AUTH_SECRET (>= 32 byte) và DATABASE_URL (hoặc OVF_DEV_MEMORY_STORE=1 cho dev cục bộ) khi khởi chạy ovf-server để bật CRUD."
          />
        )}

        {documentsEnabled && (
          <Alert
            type="info"
            className="panel-alert"
            content={`Backend lưu trữ hiện tại: ${storageBackend}. Token chỉ lưu trong sessionStorage của tab trình duyệt và luôn được xác minh chữ ký + Cedar policy phía máy chủ.`}
          />
        )}

        {principal && (
          <div className="session-summary">
            <div>
              <strong>Người dùng:</strong> <code>{principal.user_id}</code>
            </div>
            <div>
              <strong>Tenant:</strong> <code>{principal.tenant_id}</code>
            </div>
            <div className="session-roles">
              <strong>Vai trò:</strong>{' '}
              {principal.roles.map((r) => (
                <Tag key={r} color="arcoblue" size="small">
                  {r}
                </Tag>
              ))}
            </div>
          </div>
        )}

        {authError && <Alert type="error" className="panel-alert" content={authError} />}

        {authConfig?.oidc_pkce_enabled && onStartOidcLogin && (
          <div className="session-summary" style={{ marginBottom: 12 }}>
            <div style={{ marginBottom: 8 }}>
              <strong>Đăng nhập SSO (OIDC PKCE):</strong>{' '}
              <code>{authConfig.issuer || authConfig.authorize_url}</code>
            </div>
            <Button type="primary" onClick={onStartOidcLogin}>
              Đăng nhập bằng SSO (OIDC)
            </Button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="session-form">
          <div className="field-group">
            <label htmlFor={inputId} className="field-label">
              Bearer JWT Token
            </label>
            <textarea
              id={inputId}
              className="control control-mono"
              rows={3}
              value={draftToken}
              onChange={(e) => setDraftToken(e.target.value)}
              placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="form-actions">
            <Button htmlType="submit" type="primary" disabled={!documentsEnabled}>
              Xác minh & Áp dụng
            </Button>
            {currentToken && (
              <Button
                htmlType="button"
                status="danger"
                onClick={() => {
                  setDraftToken('');
                  onClearToken();
                }}
              >
                Đăng xuất phiên
              </Button>
            )}
          </div>
        </form>

        {onChangeApiBaseUrl && (
          <div className="field-group" style={{ marginTop: 14 }}>
            <label htmlFor={apiUrlInputId} className="field-label">
              API Server URL (Desktop / Kết nối máy chủ từ xa)
            </label>
            <div className="inline-create-bar">
              <input
                id={apiUrlInputId}
                className="control control-mono"
                type="url"
                value={draftApiUrl}
                onChange={(e) => setDraftApiUrl(e.target.value)}
                placeholder="Để trống để dùng cùng domain, hoặc https://api.example.com"
              />
              <Button
                htmlType="button"
                size="small"
                loading={probing}
                onClick={() => void handleTestConnection()}
              >
                Kiểm tra kết nối
              </Button>
              <Button
                htmlType="button"
                size="small"
                onClick={() => onChangeApiBaseUrl(draftApiUrl)}
              >
                Lưu máy chủ
              </Button>
            </div>
            {probeStatus && (
              <Alert
                type={probeStatus.ok ? 'success' : 'error'}
                content={probeStatus.text}
                style={{ marginTop: 8 }}
              />
            )}
          </div>
        )}

        <details className="payload-preview">
          <summary>Lệnh tạo JWT phát triển bằng ovf-cli</summary>
          <pre>{`cargo run -p ovf-engine --bin ovf-cli -- mint-token 11111111-1111-4111-8111-111111111111 alice admin`}</pre>
        </details>
      </div>
    </dialog>
  );
}
