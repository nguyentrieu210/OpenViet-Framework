const errors: Record<string, string> = {
  registrationOff: 'Tổ chức chưa mở đăng ký bằng email. Hãy liên hệ quản trị viên để nhận lời mời.',
  recoveryOff: 'Dịch vụ gửi email khôi phục chưa được bật. Hãy liên hệ quản trị viên để được hỗ trợ.',
  details: 'Kiểm tra họ tên và địa chỉ email rồi thử lại.',
  link: 'Liên kết không hợp lệ, đã được dùng hoặc đã hết hạn. Hãy yêu cầu liên kết mới.',
  policy: 'Mật khẩu chưa đáp ứng chính sách hoặc đã được dùng gần đây. Hãy chọn mật khẩu khác.',
  invalid: 'Email hoặc mật khẩu chưa đúng. Vui lòng thử lại.',
  otp: 'Mã không hợp lệ hoặc đã hết hạn. Hãy đăng nhập lại.',
  retry: 'Vui lòng đợi một lúc rồi thử lại.',
  mfa: 'Tài khoản yêu cầu khóa bảo mật chưa được hỗ trợ tại đây. Hãy liên hệ quản trị viên.',
  account: 'Tài khoản cần cập nhật thông tin hoặc xác nhận điều khoản trước khi đăng nhập.',
  unavailable: 'Chưa kết nối được với OpenViệt ID. Vui lòng thử lại.',
};

export async function send(action: string, payload: object, signal: AbortSignal) {
  const response = await fetch('/__ovf/id/' + action, {
    method:'POST', redirect:'error', cache:'no-store', credentials:action==='login'||action==='otp'?'same-origin':'omit', signal,
    headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new IdentityError(data.error);
  return data;
}

export function proof(challenge: string, signal: AbortSignal): Promise<string> {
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

export class IdentityError extends Error {
  constructor(readonly code: string) {
    super(Object.hasOwn(errors, code) ? errors[code] : errors.unavailable);
  }
}
