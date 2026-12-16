import React, { createContext, useContext, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@arco-design/web-react';
import { IconRobot, IconArrowLeft, IconArrowRight, IconUndo, IconCheckCircle, IconFile, IconArrowUp } from '@arco-design/web-react/icon';
import type { ChildRowValues } from './ChildTableEditor';
import type { FieldMetadata } from '../types';
import { normalizeSearchText } from '../registries';
import { ConnectionBar, useAIConnection } from './AIConnection';
import { ArtifactViewer, fileCommand, type Format } from './ArtifactViewer';
import { IconDownload } from '@arco-design/web-react/icon';
import { Images, useImages } from './AssistantImages';
import { RemoteTable } from './RemoteTable';
import { useWorkbench } from '../WorkbenchContext';

export type TableRange = { name: string; first: number; last: number };
type Target = { id: string; panel: string; label: string; count: number };
function useSelection() {
  const { activePanelId, workspaceActive } = useWorkbench();
  const [panel, setPanel] = useState<string | null>(null);
  const [targets, setTargets] = useState<Target[]>([]);
  useLayoutEffect(() => {
    if (workspaceActive && activePanelId !== 'assistant') setPanel(activePanelId);
  }, [workspaceActive, activePanelId]);
  const [source, select] = useState('');
  const [slot, mount] = useState<HTMLDivElement | null>(null);
  return { source, select, slot, mount, setTargets, targets: targets.filter(t => t.panel === panel) };
}
const Selection = createContext<ReturnType<typeof useSelection> | null>(null);

// The visible table owns its draft and callbacks. Only its tools render in the shared assistant.
export function SelectionProvider({ children }: React.PropsWithChildren) {
  return <Selection.Provider value={useSelection()}>{children}</Selection.Provider>;
}

// Keep the active table tools inside the native dialog, outside its data form.
export function DialogTableSlot(){
  const context=useContext(Selection);
  return context?.source?<div className="ovf-ai ovf-ai-table doc-table-tools" ref={context.mount}/>:null;
}

export function useTableSlot() {
  const context = useContext(Selection);
  if (!context?.source) return null;
  return <div className="ovf-ai ovf-ai-table" ref={context.mount} />;
}

// The navigation panel only needs the current form's table labels, never its cell values.
export function TableShortcuts() {
  const context = useContext(Selection);
  if (!context?.targets.length) return null;
  return <div className="ovf-ai-shortcuts">
    {context.targets.map(t => <button key={t.id} type="button" onClick={() => context.select(t.id)}>
      <IconRobot /><span><strong>Trợ lý bảng</strong><small>{t.label} · {t.count} dòng</small></span><IconArrowRight />
    </button>)}
  </div>;
}

interface Props {
  document?: import('./ScalarFieldControl').AttachmentContext;
  table: string;
  highlight: (range?: TableRange) => void;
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
  const creating=panel.startsWith('create:');
  const selected = context?.source === id;
  const select = context?.select;
  useLayoutEffect(() => () => select?.(old => old === id ? '' : old), [id, select]);
  useLayoutEffect(() => {
    if (!creating && selected && (!workspaceActive || (activePanelId && ![panel, 'assistant'].includes(activePanelId))))
      select?.('');
  }, [creating, selected, workspaceActive, activePanelId, panel, select]);
  const available = workspaceActive && commands.list().some(c => c.id === 'nav:assistant');
  // Never include hidden, conditionally visible, locked, identity or structured fields in this tool.
  const columns = props.columns.filter(c => !c.visible_when?.length && !c.read_only_when?.length &&
    !c.read_only && !c.unique && ['text', 'textarea', 'integer', 'decimal'].includes(c.field_type));
  const register = context?.setTargets;
  const { label, rows: { length: count } } = props;
  useLayoutEffect(() => {
    if (creating || !available || !columns.length || !register) return;
    register(prev => [...prev, { id, panel, label, count }]);
    return () => register(prev => prev.filter(t => t.id !== id));
  }, [creating, available, register, id, panel, label, count, columns.length]);
  if (!context || !available || !columns.length) return null;
  return <>
    <Button className="ovf-ai-launch" aria-pressed={selected} size="small" icon={<IconRobot />} onClick={() => {
      if(creating){context.select(selected?'':id);return;}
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

function TableTools({ document, table, highlight, columns, rows, label, change, close }: Props & { close: () => void }) {
  const { source } = useAIConnection();
  const images = useImages();
  const local = source === 'local';
  const [format, selectFormat] = useState<Format>();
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
  useLayoutEffect(() => {
    if (valid) highlight({ name, first, last });
    return () => highlight();
  }, [highlight, name, first, last, valid]);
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
    const file = fileCommand(text);
    if (file && document) { selectFormat(file); setRequest(undefined); return; }
    selectFormat(undefined);
    setRequest({ rows, op: interpret(text) });
  }
  const reset = () => setRequest(undefined);
  useLayoutEffect(() => { reset(); selectFormat(undefined); }, [source]);
  const result = React.useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (request) result.current?.scrollIntoView({ block: 'nearest' });
  }, [request]);
  const prompt = React.useRef<HTMLInputElement>(null);
  return <section aria-label="Trợ lý bảng" {...(local && images.handlers)}>
    <header className="ovf-ai-head">
      <Button size="small" type="text" icon={<IconArrowLeft />} onClick={close}>{document?.documentId?'Điều hướng ứng dụng':'Về bảng'}</Button>
      <small>Trợ lý bảng</small>
    </header>
    <ConnectionBar table />
    <div className="ovf-ai-scroll">
      <div className="ovf-ai-title"><IconFile /><h3>{label}</h3><span>{rows.length} dòng</span></div>
      <div className="ovf-ai-range">
        <label>Cột dữ liệu<select className="control" value={name} onChange={e => {
          choose(e.target.value); reset(); type(''); setMode('Hỏi');
        }}>{columns.map(c => <option key={c.name} value={c.name}>{c.label}</option>)}</select></label>
        <div className="ovf-ai-bounds">
          <label>Từ dòng<input className="control" type="number" min="1" max={rows.length}
            value={start} onChange={e => { from(e.target.value); reset(); }} /></label>
          <label>Đến dòng<input className="control" type="number" min="1" max={rows.length}
            value={end} onChange={e => { to(e.target.value); reset(); }} /></label>
        </div>
        {valid ? <small className="ovf-ai-selected">Đã chọn {cells.length} ô · {field.label}</small>
          : <small role="alert">Chọn từ 1 đến 500 dòng liên tiếp trong bảng.</small>}
      </div>
      {document && format && <ArtifactViewer format={format} choose={selectFormat} origin={document}
        name={name} label={field?.label || name} table={table} first={first} cells={cells} rows={rows} />}
      <div className="ovf-ai-modes" role="group" aria-label="Chế độ trợ lý">
        {['Hỏi', 'Lập kế hoạch', 'Chỉnh sửa'].map(m =>
          <button type="button" key={m} aria-pressed={!format && m === mode} disabled={numeric && m !== 'Hỏi'}
            onClick={() => { selectFormat(undefined); setMode(m); reset(); type(''); prompt.current?.focus(); }}>{m}</button>)}
        {document && <button type="button" aria-pressed={!!format} onClick={() => { reset(); selectFormat(format ? undefined : 'xlsx'); }}><IconDownload /> Tạo tệp</button>}
      </div>
      {!format && <>
      <small className="ovf-ai-help">{numeric ? 'Cột số chỉ hỗ trợ hỏi để giữ nguyên giá trị.' :
        mode === 'Hỏi' ? 'Kiểm tra vùng đã chọn mà không sửa dữ liệu.' :
        mode === 'Lập kế hoạch' ? 'Xem trước từng thay đổi trên các dòng đã chọn.' :
        'Chỉ cập nhật bản nháp sau khi bạn áp dụng.'}</small>
      {!local && document && <RemoteTable onFile={selectFormat}
        key={JSON.stringify([source, document.documentId, name, mode, first, last])}
        images={images} table={{document, table, column: name, first, cells, rows,
          mode: numeric || mode === 'Hỏi' ? 'ask' : mode === 'Lập kế hoạch' ? 'plan' : 'edit',
          apply: after => { setUndo({ before: rows, after }); change(after); } }}
      />}
      {local && <div className="ovf-ai-suggestions">{suggestions.map(key =>
        <button type="button" key={key} disabled={!valid} onClick={() => run(operations[key])}>{operations[key]}</button>)}
      </div>}
      {local && request && <div className="ovf-ai-result" role="status" ref={result}>{request.rows !== rows || !valid ? 'Bảng đã đổi. Hãy chọn lại lệnh.' :
        !op || !suggestions.includes(op) ? 'Hãy chọn một lệnh gợi ý cho chế độ này.' :
        op === 'count' ? cells.filter(s => !s.trim()).length + ' ô trống trong ' + cells.length + ' ô' :
        op === 'sum' ? total(cells) : <>
          <strong>{operations[op]} · {edits.length} ô thay đổi</strong>
          {edits.length > 0 && <>
            <div className="ovf-ai-changes" tabIndex={0} role="region" aria-label="Thay đổi dự kiến">
              {edits.map(edit => <div key={edit.index}>
                <small>Dòng {edit.index + 1}</small><del>{edit.before}</del><IconArrowRight aria-label="thành" /><ins>{edit.after}</ins>
              </div>)}
            </div>
            {mode === 'Lập kế hoạch'
              ? <Button long onClick={() => setMode('Chỉnh sửa')}>Chuyển sang chỉnh sửa</Button>
              : <Button long type="primary" onClick={apply}>Áp dụng vào bản nháp</Button>}
          </>}
        </>}</div>}
      </>}
      {undo?.after === rows && <div className="ovf-ai-undo" role="status"><IconCheckCircle />Đã sửa trên phiếu, chưa lưu.
        <Button size="small" type="text" icon={<IconUndo />} onClick={() => { change(undo.before); setUndo(undefined); reset(); }}>Hoàn tác</Button></div>}
    </div>
    {local && !format && <form className="ovf-ai-compose" onSubmit={e => {
      e.preventDefault();
      e.stopPropagation();
      if (valid && input.trim()) run(input);
    }}>
      <input ref={prompt} aria-label="Lệnh trên vùng chọn" maxLength={120} value={input}
        placeholder={'Nhập lệnh, ví dụ “' + operations[suggestions[0]] + '”'} autoComplete="off"
        onChange={e => { type(e.target.value); reset(); }}
        onKeyDown={e => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault(); }} />
      <Images state={images} />
      {images.items.length > 0 && <small>Ảnh chưa gửi. Chọn nguồn OpenAI có hỗ trợ ảnh để đọc hoặc trích dữ liệu.</small>}
      <footer><small>Xử lý trên thiết bị</small>
        <Button htmlType="submit" shape="circle" type="primary" icon={<IconArrowUp />} aria-label="Xem kết quả"
          title="Xem kết quả" disabled={!valid || !input.trim()} />
      </footer>
    </form>}
  </section>;
}
