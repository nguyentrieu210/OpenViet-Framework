import React, { createContext, useContext, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@arco-design/web-react';
import { IconRobot } from '@arco-design/web-react/icon';
import type { ChildRowValues } from './ChildTableEditor';
import type { FieldMetadata } from '../types';
import { normalizeSearchText } from '../registries';
import { useWorkbench } from '../WorkbenchContext';

function useSelection() {
  const [source, select] = useState('');
  const [slot, mount] = useState<HTMLDivElement | null>(null);
  return { source, select, slot, mount };
}
const Selection = createContext<ReturnType<typeof useSelection> | null>(null);

// One destination per Dockview. Keep the draft and all editor callbacks in the source form.
export function SelectionProvider({ children }: React.PropsWithChildren) {
  return <Selection.Provider value={useSelection()}>{children}</Selection.Provider>;
}

export function useTableSlot() {
  const context = useContext(Selection);
  if (!context?.source) return null;
  return <div className="ovf-ai ovf-ai-table" ref={context.mount} />;
}

interface Props {
  id: string;
  panel: string;
  label: string;
  columns: FieldMetadata[];
  rows: ChildRowValues[];
  change: (next: ChildRowValues[]) => void;
}

export function TableAssistant(props: Props) {
  const context = useContext(Selection);
  const { commands, activePanelId, workspaceActive } = useWorkbench();
  const { id, panel } = props;
  const selected = context?.source === id;
  const select = context?.select;
  useLayoutEffect(() => () => select?.(old => old === id ? '' : old), [id, select]);
  useLayoutEffect(() => {
    if (selected && (!workspaceActive || (activePanelId && ![panel, 'assistant'].includes(activePanelId))))
      select?.('');
  }, [selected, workspaceActive, activePanelId, panel, select]);
  if (!context || !workspaceActive || !commands.list().some(c => c.id === 'nav:assistant')) return null;
  // Never include hidden, conditionally visible, locked, identity or structured fields in this tool.
  const columns = props.columns.filter(c => !c.visible_when?.length && !c.read_only_when?.length &&
    !c.read_only && !c.unique && ['text', 'textarea', 'integer', 'decimal'].includes(c.field_type));
  if (!columns.length) return null;
  return <>
    <Button size="small" icon={<IconRobot />} onClick={() => {
      if (commands.execute('nav:assistant')) context.select(id);
    }}>Trợ lý bảng</Button>
    {selected && context.slot && createPortal(
      <TableTools {...props} columns={columns} close={() => context.select('')} />, context.slot, id)}
  </>;
}

function total(cells: string[]) {
  const values = cells.filter(Boolean);
  if (!values.length || values.some(s => s.length > 100 || !/^[+-]?\d+(\.\d+)?$/.test(s)))
    return 'Cần dữ liệu số hợp lệ để tính tổng.';
  const scale = Math.max(...values.map(s => s.split('.')[1]?.length ?? 0));
  const sum = values.reduce((acc, s) => {
    const [whole, part = ''] = s.split('.');
    return acc + BigInt(whole + part.padEnd(scale, '0'));
  }, 0n);
  const digits = (sum < 0n ? -sum : sum).toString().padStart(scale + 1, '0');
  return 'Tổng bằng ' + (sum < 0n ? '-' : '') +
    (scale ? digits.slice(0, -scale) + ',' + digits.slice(-scale) : digits);
}

const operations = {
  upper: 'Viết hoa', lower: 'Viết thường', trim: 'Xóa khoảng trắng thừa',
  count: 'Đếm ô trống', sum: 'Tính tổng',
};
type Operation = keyof typeof operations;
function interpret(input: string): Operation | undefined {
  const text = normalizeSearchText(input).trim().replace(/[?.!]+$/, '')
    .replace(/^(hay |vui long |giup toi )/, '').replace(/ (giup toi|cho toi|vung da chon|cot nay)$/, '');
  if (/^(tinh )?tong( cong)?$/.test(text)) return 'sum';
  if (/^(dem (so )?|co bao nhieu )o trong$/.test(text)) return 'count';
  if (/^(viet|in|chuyen thanh chu) hoa$/.test(text)) return 'upper';
  if (/^(viet|in|chuyen thanh chu) thuong$/.test(text)) return 'lower';
  if (/^(xoa|bo|loai bo) (khoang trang|dau cach) thua$/.test(text)) return 'trim';
}

function TableTools({ columns, rows, label, change, close }: Props & { close: () => void }) {
  const [name, choose] = useState(columns[0].name);
  const [start, from] = useState('1');
  const [end, to] = useState(String(Math.min(rows.length, 500)));
  const [mode, setMode] = useState('Hỏi');
  const [input, type] = useState('');
  const [request, setRequest] = useState<{ rows: ChildRowValues[]; op?: Operation }>();
  const [undo, setUndo] = useState<{ before: ChildRowValues[]; after: ChildRowValues[] }>();
  const field = columns.find(c => c.name === name);
  const numeric = field?.field_type === 'decimal' || field?.field_type === 'integer';
  const first = Number(start), last = Number(end);
  const valid = field && Number.isInteger(first) && Number.isInteger(last) &&
    first >= 1 && last >= first && last <= rows.length && last - first < 500;
  const cells = valid ? rows.slice(first - 1, last).map(row => String(row[name] ?? '')) : [];
  const suggestions: Operation[] = mode === 'Hỏi' ? (numeric ? ['sum', 'count'] : ['count'])
    : numeric ? [] : ['upper', 'lower', 'trim'];
  const op = request?.op;
  const edits = cells.flatMap((before, i) => {
    const after = op === 'upper' ? before.toLocaleUpperCase('vi') :
      op === 'lower' ? before.toLocaleLowerCase('vi') :
      op === 'trim' ? before.trim().replace(/[ \t]+/g, ' ') : before;
    return after === before ? [] : [{ index: first - 1 + i, before, after }];
  });
  function apply() {
    if (!valid || mode !== 'Chỉnh sửa' || !op || !suggestions.includes(op) ||
        rows !== request?.rows || !edits.length) return;
    const after = [...rows];
    for (const edit of edits) after[edit.index] = { ...rows[edit.index], [name]: edit.after };
    setUndo({ before: rows, after });
    setRequest(undefined);
    change(after);
  }
  function run(text: string) {
    type(text);
    setRequest({ rows, op: interpret(text) });
  }
  const reset = () => setRequest(undefined);
  return <section aria-label="Trợ lý bảng">
    <Button size="small" type="text" onClick={close}>← Điều hướng ứng dụng</Button>
    <h3>{label}</h3>
    <label>Cột dữ liệu<select className="control" value={name} onChange={e => {
      choose(e.target.value); reset(); type(''); setMode('Hỏi');
    }}>{columns.map(c => <option key={c.name} value={c.name}>{c.label}</option>)}</select></label>
    <div className="panel-actions">
      <label>Từ dòng<input className="control" type="number" min="1" max={rows.length}
        value={start} onChange={e => { from(e.target.value); reset(); }} /></label>
      <label>Đến dòng<input className="control" type="number" min="1" max={rows.length}
        value={end} onChange={e => { to(e.target.value); reset(); }} /></label>
    </div>
    {!valid && <p role="alert">Chọn từ 1 đến 500 dòng liên tiếp trong bảng.</p>}
    <div className="panel-actions">{['Hỏi', 'Lập kế hoạch', 'Chỉnh sửa'].map(m =>
      <Button key={m} size="small" aria-pressed={m === mode} type={m === mode ? 'primary' : 'secondary'}
        onClick={() => { setMode(m); reset(); type(''); }}>{m}</Button>)}</div>
    <p><small>{numeric ? 'Cột số chỉ hỗ trợ hỏi để giữ nguyên giá trị.' : 'Lệnh có sẵn · Xử lý trên thiết bị'}</small></p>
    <div className="ovf-ai-options">{suggestions.map(key =>
      <button className="ovf-ai-option" type="button" key={key} disabled={!valid}
        onClick={() => run(operations[key])}>{operations[key]}</button>)}</div>
    {!!suggestions.length && <div className="panel-actions">
      <input className="control" aria-label="Lệnh trên vùng chọn" maxLength={120} value={input}
        placeholder={operations[suggestions[0]]} onChange={e => { type(e.target.value); reset(); }}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (valid) run(input); }
        }} />
      <Button size="small" disabled={!valid || !input.trim()} onClick={() => run(input)}>Xem kết quả</Button>
    </div>}
    {request && <div role="status">{request.rows !== rows || !valid ? 'Bảng đã đổi. Hãy chọn lại lệnh.' :
      !op || !suggestions.includes(op) ? 'Hãy chọn một lệnh gợi ý cho chế độ này.' :
      op === 'count' ? cells.filter(s => !s.trim()).length + ' ô trống trong ' + cells.length + ' ô' :
      op === 'sum' ? total(cells) : <>
        <p>{operations[op]} · {edits.length} ô thay đổi</p>
        {edits.map(edit => <p key={edit.index}>Dòng {edit.index + 1} · <del>{edit.before}</del> → <ins>{edit.after}</ins></p>)}
        {edits.length > 0 && (mode === 'Lập kế hoạch'
          ? <Button onClick={() => setMode('Chỉnh sửa')}>Chuyển sang chỉnh sửa</Button>
          : <Button type="primary" onClick={apply}>Áp dụng vào bản nháp</Button>)}
      </>}</div>}
    {undo?.after === rows && <p role="status">Đã sửa trên phiếu, chưa lưu.{' '}
      <Button size="small" onClick={() => { change(undo.before); setUndo(undefined); reset(); }}>Hoàn tác</Button></p>}
  </section>;
}
