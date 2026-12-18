import type { Profile } from './project';

// SPEC 117 FR-1175: why Căn ảnh or Chạy tự động cannot run at once. Empty when it can.
export function quickOff(
  launch: 'align' | 'auto',
  s: { busy: boolean; photos: number; missing: number; needGPS: boolean; stage: Profile['stage'] },
) {
  if (s.busy) return 'Đang xử lý';
  if (!s.photos) return 'Chưa có ảnh';
  if (s.missing) return 'Cần thêm ' + s.missing + ' ảnh';
  if (s.needGPS) return 'Cần GPS hoặc mốc đo';
  return launch === 'auto' && s.stage === 'align' ? 'Thiết lập đang chọn Chỉ căn ảnh' : '';
}
