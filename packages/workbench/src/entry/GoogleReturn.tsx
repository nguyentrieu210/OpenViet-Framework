import {useEffect, useState} from 'react';
import {Spin, Button} from '@arco-design/web-react';
import type {AuthConfig} from '../types';
import {finishRauthyGoogleReturn} from '../identity/rauthy';
import {navigate} from '../identity/navigation';
import './recovery.css';

export function GoogleReturn({config}: {config: AuthConfig}) {
  const [error, setError] = useState('');
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    const start = window.setTimeout(() => {
      void finishRauthyGoogleReturn(config, request.signal).then(() => {
        if (!request.signal.aborted) setFinished(true);
      }).catch((reason: unknown) => {
        if (request.signal.aborted) return;
        const code = reason instanceof Error ? reason.message : '';
        setError(code === 'google_cancelled' ? 'Bạn đã hủy đăng nhập Google.'
          : code === 'google_expired' ? 'Phiên đăng nhập đã hết hạn. Vui lòng bắt đầu lại.'
          : 'Chưa hoàn tất đăng nhập Google. Hãy quay lại cửa sổ đăng nhập và thử lại.');
      });
    }, 0);
    return () => {window.clearTimeout(start); request.abort();};
  }, [config]);
  return <section className="ovf-recovery"><div className="ovf-recovery-card">
    <h1>Đăng nhập Google</h1>
    {error ? <p role="alert">{error}</p> : finished ?
      <p role="status">Đã chuyển kết quả về cửa sổ đăng nhập. Bạn có thể đóng cửa sổ này.</p> :
      <p role="status"><Spin size={16}/> Đang xác minh đăng nhập…</p>}
    {error && <Button onClick={() => navigate('/login', {replace: true})}>Quay lại đăng nhập</Button>}
  </div></section>;
}
