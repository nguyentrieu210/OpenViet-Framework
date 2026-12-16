import {conditionsMatch, fieldInputValue, fieldPayload} from '../../fieldValues';
import type {DocumentRecord, FieldMetadata} from '../../types';
import {widget} from './presentation';

export function visibleColumns(fields: FieldMetadata[], saved: string[]) {
  const byName = new Map(fields.map(f => [f.name, f]));
  const visible = [...new Set(saved)].map(name => byName.get(name)).filter(f => f !== undefined);
  if (visible.length) return visible;
  const defaults = fields.filter(f => f.in_list_view);
  return defaults.length ? defaults : fields.slice(0, 3);
}

export function moveColumn(names: string[], source: string, target: string) {
  const from = names.indexOf(source), to = names.indexOf(target);
  if (from < 0 || to < 0 || from === to) return names;
  const next = [...names];
  next.splice(from, 1);
  next.splice(to, 0, source);
  return next;
}

export function editableField(field: FieldMetadata, fields: FieldMetadata[], row: DocumentRecord, locked: ReadonlySet<string>) {
  if (row.status !== 'draft' || field.read_only || field.mask_preview || locked.has(field.name)) return false;
  if (!['input', 'combobox', 'check'].includes(widget(field).editor) && field.field_type !== 'textarea') return false;
  return (!field.visible_when?.length || conditionsMatch(field.visible_when, row.data, fields))
    && !conditionsMatch(field.read_only_when, row.data, fields);
}

export function cellChange(field: FieldMetadata, fields: FieldMetadata[], row: DocumentRecord, text: string) {
  const old = row.data[field.name];
  if (fieldInputValue(field, old) === text) return {changed: false};
  const value = !text.trim() ? null : field.field_type === 'boolean' ? text === 'true' : fieldPayload(field, text);
  const next = {...row.data, [field.name]: value};
  if (value === null && (field.required || conditionsMatch(field.required_when, next, fields)))
    return {error: 'Cần nhập ' + field.label + '.'};
  if (value !== null && field.field_type === 'integer' && typeof value !== 'number')
    return {error: 'Cần nhập số nguyên hợp lệ.'};
  if (value !== null && field.field_type === 'decimal' && !/^[+-]?\d+(\.\d+)?$/.test(text))
    return {error: 'Dùng dấu chấm để ngăn cách phần thập phân.'};
  if (conditionsMatch(field.read_only_when, next, fields) ||
      (field.visible_when?.length && !conditionsMatch(field.visible_when, next, fields)))
    return {error: 'Giá trị này làm trường bị ẩn hoặc khóa.'};
  return {changed: (old ?? null) !== value, value};
}

export async function patchCell(row: DocumentRecord, name: string, value: unknown, token: string, signal: AbortSignal, send:typeof fetch = fetch) {
  const url = '/api/docs/' + [row.app, row.doctype, row.id].map(encodeURIComponent).join('/');
  const response = await send(url, {
    method: 'PATCH', signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: JSON.stringify({expected_version: row.version, data: {[name]: value}}),
  });
  const body = await response.json().catch(() => null);
  if (response.ok && body?.id === row.id && body.version > row.version) return {saved: body as DocumentRecord};
  if (response.status === 409) return {error: 'Phiếu đã thay đổi. Kiểm tra lại phiên bản mới.'};
  if (response.status === 403) return {error: 'Không có quyền sửa phiếu.'};
  if (response.status === 401) return {error: 'Phiên đăng nhập hết hạn.', stop: true};
  if (response.status === 429) return {error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.', stop: true};
  if (response.status >= 500 || response.ok) return {error: 'Chưa xác nhận được kết quả lưu.', stop: true};
  return {error: String(body?.errors?.[0]?.message || body?.message || 'Không lưu được phiếu.')};
}
