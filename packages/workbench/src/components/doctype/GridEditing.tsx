import {useDocumentFetch} from '../../WorkbenchContext';
import {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {Button} from '@arco-design/web-react';
import {IconCheck, IconClose, IconDownload, IconEdit} from '@arco-design/web-react/icon';
import {useWorkbench} from '../../WorkbenchContext';
import {fieldInputValue} from '../../fieldValues';
import type {DocumentRecord, FieldMetadata, RegisteredDocType} from '../../types';
import {ScalarFieldControl} from '../ScalarFieldControl';
import {DocumentDialog} from './DocumentOverlays';
import {cellLabel, widget} from './presentation';
import {cellChange, editableField, patchCell} from './grid';
import './grid.css';

export interface GridAccess {
  readonlyFields: ReadonlySet<string>;
  canUpdateRow: (row: DocumentRecord) => boolean;
  onGridLock: (locked: boolean) => void;
  onGridSaved: (saved: DocumentRecord[]) => void;
}

interface Options extends GridAccess {
  doc: RegisteredDocType;
  fields: FieldMetadata[];
  rows: DocumentRecord[];
  queryKey: string;
  disabled: boolean;
  exporting: boolean;
  exportSelected: (rows: DocumentRecord[]) => void;
}

export function useGridEditing({
  doc, fields, rows, queryKey, disabled, exporting, exportSelected,
  readonlyFields, canUpdateRow, onGridLock, onGridSaved,
}: Options) {
  const documentFetch = useDocumentFetch();
  const {authToken} = useWorkbench();
  const controlId = useId();
  const anchor = useRef('');
  const [selection, select] = useState(new Map<string, number>());
  const [edit, setEdit] = useState<{row?: DocumentRecord; name: string; text: string}>();
  const [progress, setProgress] = useState('');
  const [report, setReport] = useState<{summary: string; errors: string[]}>();
  const stopRequested = useRef(false);
  const [stopping,setStopping] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const origin = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const busy = !!progress;
  const locked = !!edit;
  const selected = rows.filter(row => selection.get(row.id) === row.version);
  const checked = selected.length > 0 && selected.length === rows.length;
  const canEdit = (row: DocumentRecord, f: FieldMetadata) =>
    canUpdateRow(row) && editableField(f, doc.fields, row, readonlyFields);
  const choices = selected.length ? fields.filter(f => !f.unique && selected.some(row => canEdit(row, f))) : [];
  const field = fields.find(f => f.name === edit?.name);
  const single = edit?.row;
  const targets = single ? [single] : selected;
  const eligible = field ? targets.filter(row => canEdit(row, field)) : [];
  const changes = field && edit ? eligible.map(row => ({
    row, ...cellChange(field, doc.fields, row, edit.text),
  })) : [];
  const writes = changes.filter(c => c.changed);
  const error = changes.find(c => c.error)?.error;
  const ready = !!field && !error && (single ? eligible.length === 1 : !!edit?.text.trim() && writes.length > 0);

  useEffect(() => {
    anchor.current = '';
    select(new Map());
    setReport(undefined);
  }, [queryKey]);
  useEffect(() => {
    if (!disabled && selected.length !== selection.size)
      select(new Map(selected.map(row => [row.id, row.version])));
  }, [rows, disabled, selection]);
  useLayoutEffect(() => {
    onGridLock(locked);
    if (!locked) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => { onGridLock(false); window.removeEventListener('beforeunload', warn); };
  }, [locked, onGridLock]);
  useLayoutEffect(() => () => pending.current?.abort(), [authToken]);
  useEffect(() => {
    setProgress('');
    setEdit(undefined);
  }, [authToken]);
  useLayoutEffect(() => {
    if (!single) return;
    const input = document.getElementById(controlId);
    input?.focus();
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) input.select();
  }, [single, controlId]);

  function toggle(row: DocumentRecord, index: number, range: boolean) {
    const start = range ? rows.findIndex(r => r.id === anchor.current) : -1;
    const next = new Map(selection);
    const remove = next.has(row.id);
    for (const item of start < 0 ? [row] : rows.slice(Math.min(start, index), Math.max(start, index) + 1)) {
      if (remove) next.delete(item.id);
      else next.set(item.id, item.version);
    }
    anchor.current = row.id;
    select(next);
  }

  // A save may re-sort the list. Restore focus by row identity after refreshing.
  useLayoutEffect(() => {
    if (!locked && !disabled && restoreFocus.current) {
      restoreFocus.current.focus();
      restoreFocus.current = null;
    }
  }, [locked, disabled, rows]);

  function close(focus = origin.current) {
    restoreFocus.current = focus;
    setEdit(undefined);
  }

  async function commit(direction = 0) {
    if (pending.current || !ready || !field || disabled) return;
    const input = document.getElementById(controlId) as HTMLInputElement | null;
    if (!input?.reportValidity()) return;
    const cells = Array.from(origin.current?.closest('tbody')?.querySelectorAll<HTMLElement>('[data-editable]') ?? []);
    const focus = cells[cells.indexOf(origin.current!) + direction] ?? origin.current;
    if (!writes.length) { close(focus); return; }

    const controller = new AbortController();
    stopRequested.current=false;
    setStopping(false);
    pending.current = controller;
    const saved: DocumentRecord[] = [];
    const errors: string[] = [];
    const failed = new Map<string, number>();
    let stopped = false;
    try {
      for (const [i, change] of writes.entries()) {
        const {row, value} = change;
        setProgress('Đang lưu ' + (i + 1) + '/' + writes.length);
        const result = stopped || stopRequested.current ? {error: 'Chưa gửi.'} :
          await patchCell(row, field.name, value, authToken, controller.signal, documentFetch)
            .catch(() => ({error: 'Mất kết nối. Kiểm tra lại trước khi thử lại.', stop: true}));
        if (controller.signal.aborted) return;
        if ('saved' in result && result.saved) saved.push(result.saved);
        else {
          const label = row.doc_no || 'Dòng ' + (rows.indexOf(row) + 1);
          errors.push(label + ' · ' + result.error);
          failed.set(row.id, row.version);
          if ('stop' in result && result.stop) stopped = true;
        }
      }
      if (!single) { select(failed); anchor.current = ''; }
      setReport({
        summary: 'Đã lưu ' + saved.length + '/' + writes.length + ' phiếu' +
          (targets.length > writes.length ? ' · Bỏ qua ' + (targets.length - writes.length) : ''),
        errors,
      });
      close(focus);
      onGridSaved(saved);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setProgress('');
    }
  }

  const changeText = (text: string) => setEdit(current => current && {...current, text});
  const control = field && edit && (field.field_type === 'boolean' ?
    <select id={controlId} className="control" aria-label={field.label} value={edit.text}
      disabled={busy} onChange={e => changeText(e.target.value)}>
      <option value="">Chọn…</option><option value="true">Có</option><option value="false">Không</option>
    </select> :
    <ScalarFieldControl id={controlId} parentApp={doc.app} field={field} value={edit.text}
      compact={!!single} locked={busy} hasError={!!error} onChange={changeText}/>);

  function cell(row: DocumentRecord, col: FieldMetadata, titleKey?: string) {
    const label = cellLabel(doc.app, col, row.data[col.name]);
    const editable = canEdit(row, col);
    const active = single?.id === row.id && edit?.name === col.name;
    const start = (el: HTMLElement) => {
      if (locked || disabled || !editable) return;
      origin.current = el;
      setReport(undefined);
      setEdit({row, name: col.name, text: fieldInputValue(col, row.data[col.name])});
    };
    return <td key={col.name} data-field={col.name} data-label={col.label} data-type={col.field_type}
      className={widget(col).numeric ? 'wb-numeric-cell' : col.name === titleKey ? 'doc-subject' : undefined}
      data-editable={editable || undefined} tabIndex={editable ? disabled ? -1 : 0 : undefined}
      aria-label={editable && !active ? label : undefined}
      title={editable && !active ? 'Nhấp đúp hoặc nhấn F2 để sửa' : undefined}
      onDoubleClick={e => start(e.currentTarget)}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (active) {
          e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); if (!busy) close(); }
          if ((e.key === 'Enter' && !(e.target instanceof HTMLButtonElement) && !(e.shiftKey && e.target instanceof HTMLTextAreaElement))
            || (e.key === 'Tab' && !(e.target instanceof HTMLButtonElement))
            || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) {
            e.preventDefault();
            void commit(e.key === 'Tab' ? e.shiftKey ? -1 : 1 : 0);
          }
        } else if (!e.ctrlKey && !e.metaKey && editable && e.target === e.currentTarget && (e.key === 'F2' || e.key === 'Enter')) {
          e.preventDefault(); start(e.currentTarget);
        }
      }}>
      {active ? <div className="doc-cell-edit">
        {control}
        <button type="button" aria-label="Lưu ô" title="Lưu (Enter)" disabled={!ready || busy} onClick={() => void commit()}><IconCheck/></button>
        <button type="button" aria-label="Hủy sửa ô" title="Hủy (Esc)" disabled={busy} onClick={() => close()}><IconClose/></button>
        {error && <small role="alert">{error}</small>}
      </div> : <>
        <span>{label}</span>
        {editable && !locked && <button type="button" className="doc-cell-pencil" tabIndex={-1} aria-label={'Sửa ' + col.label}
          disabled={disabled} onClick={e => start(e.currentTarget.closest('td')!)}><IconEdit/></button>}
      </>}
    </td>;
  }

  const blocked = disabled || locked || exporting;
  function startBulk(el: HTMLElement) {
    origin.current = el.closest('tr');
    setReport(undefined);
    setEdit({name: '', text: ''});
  }
  function selectPage(all: boolean) {
    anchor.current = '';
    select(all ? new Map(rows.map(row => [row.id,row.version])) : new Map());
  }
  return {
    locked, cell,
    selectionKey(e: React.KeyboardEvent<HTMLTableRowElement>,row: DocumentRecord,index: number) {
      if (blocked || e.nativeEvent.isComposing || e.altKey || !(e.target instanceof HTMLElement)
          || !e.target.matches('tr, td')) return false;
      const command=e.ctrlKey || e.metaKey;
      if (command && e.key.toLowerCase()==='a') selectPage(true);
      else if (e.key==='Escape' && selected.length) selectPage(false);
      else if (command && e.key==='Enter' && choices.length) startBulk(e.currentTarget);
      else if (!command && e.key===' ') {if(!e.repeat) toggle(row,index,e.shiftKey);}
      else return false;
      e.preventDefault(); e.stopPropagation(); return true;
    },
    isSelected: (row: DocumentRecord) => selection.get(row.id) === row.version,
    checkRow: (row: DocumentRecord, index: number) => <td className="doc-grid-check">
      <input type="checkbox" aria-label={'Chọn dòng ' + (index + 1)} disabled={blocked}
        checked={selection.get(row.id) === row.version}
        onChange={e => toggle(row, index, (e.nativeEvent as MouseEvent).shiftKey)}/>
    </td>,
    checkAll: <input type="checkbox" aria-label="Chọn cả trang" disabled={!rows.length || blocked}
      ref={el => { if (el) el.indeterminate = !!selected.length && !checked; }}
      checked={checked} onChange={() => selectPage(!checked)}/>,
    actions: <>
      {report && <div className="doc-grid-report" role={report.errors.length ? 'alert' : 'status'}>
        <div>{report.summary}
          {report.errors.map(message => <div key={message}>{message}</div>)}
        </div>
        <button type="button" aria-label="Đóng kết quả" onClick={() => setReport(undefined)}><IconClose/></button>
      </div>}
      {!!selected.length && <div className="doc-selection" role="group" aria-label="Thao tác đã chọn">
        <strong>Đã chọn {selected.length}</strong>
        {!!choices.length && <button type="button" disabled={blocked} onClick={e=>startBulk(e.currentTarget)}><IconEdit/>Cập nhật</button>}
        <button type="button" disabled={blocked} onClick={() => exportSelected(selected)}><IconDownload/>Xuất CSV</button>
        <button type="button" aria-label="Bỏ chọn" title="Bỏ chọn" disabled={blocked}
          onClick={() => { anchor.current = ''; select(new Map()); }}><IconClose/></button>
      </div>}
      {edit && !single && <DocumentDialog title="Cập nhật nhiều dòng" busy={busy} close={() => close()}>
        <div className="doc-grid-bulk">
          <label>Trường cần sửa
            <select className="control" value={edit.name} disabled={busy}
              onChange={e => setEdit({name: e.target.value, text: ''})}>
              <option value="">Chọn trường…</option>
              {choices.map(f => <option key={f.name} value={f.name}>{f.label}</option>)}
            </select>
          </label>
          {field && <label>Giá trị mới{control}</label>}
          {error && <span role="alert">{error}</span>}
          <div role="status">{progress || (field
            ? eligible.length + '/' + targets.length + ' phiếu cho phép sửa' +
              (edit.text && !error && eligible.length > writes.length ? ' · ' + (eligible.length - writes.length) + ' đã có giá trị này' : '')
            : 'Đã chọn ' + targets.length + ' phiếu')}</div>
          {field && edit.text.trim() && !error && <div className="doc-bulk-preview">
            <table aria-label="Xem trước cập nhật">
              <thead><tr><th>Phiếu</th><th>Hiện tại</th><th>Sau cập nhật</th></tr></thead>
              <tbody>{targets.map(row=>{
                const change=changes.find(c=>c.row===row);
                return <tr key={row.id}>
                  <td>{row.doc_no || 'Dòng '+(rows.indexOf(row)+1)}</td>
                  <td>{change ? cellLabel(doc.app,field,row.data[field.name]) : '—'}</td>
                  <td>{!change ? 'Không được sửa' : !change.changed ? 'Giữ nguyên' :
                    <strong>{cellLabel(doc.app,field,change.value)}</strong>}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>}
          <footer>
            {busy ? <Button disabled={stopping} onClick={()=>{stopRequested.current=true;setStopping(true);}}>
              {stopping?'Đang dừng…':'Dừng sau phiếu này'}
            </Button> : <Button onClick={() => close()}>Hủy</Button>}
            <Button type="primary" disabled={!ready || disabled || busy} onClick={() => void commit()}>
              Cập nhật {ready ? writes.length : 0} phiếu
            </Button>
          </footer>
        </div>
      </DocumentDialog>}
    </>,
  };
}
