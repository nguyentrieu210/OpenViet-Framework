import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Button } from '@arco-design/web-react';
import { IconArrowRight, IconCheckCircle } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { aiRequest, queryLimit, tableAnswer, tools, type TableAnswer, type TableQuery, type ImageQuery } from '../aiClient';
import { useAIConnection } from './AIConnection';
import { fileCommand, type Format } from './ArtifactViewer';
import { Images, useImages } from './AssistantImages';
import type { ChildRowValues } from './ChildTableEditor';
import type { AttachmentContext } from './ScalarFieldControl';

type Table = {
  document: AttachmentContext; table: string; column: string; first: number; cells: string[]; rows: ChildRowValues[];
  mode: TableQuery['mode']; apply: (after: ChildRowValues[]) => void;
};
type State = 'draft' | 'review' | 'waiting' | 'ready' | 'stopped' | 'stale' | 'failed';
const messages: Record<string, string> = {
  invalid_image: 'Ảnh không hợp lệ. Hãy dùng PNG hoặc JPEG.',
  image_limit: 'Ảnh vượt giới hạn dung lượng hoặc kích thước.',
  vision_unavailable: 'Mô hình chưa hỗ trợ đọc ảnh. Chọn mô hình hỗ trợ ảnh hoặc gỡ ảnh.',
};

type InlineChat = {
  draft:string;
  review:RefObject<HTMLButtonElement|null>;
  onWaiting:(waiting:boolean)=>void;
  onAnswer:(prompt:string, answer:string, events:string[])=>void;
};
export function RemoteTable({ table, images, onFile, chat }: { chat?:InlineChat; onFile?: (format: Format) => void; table?: Table; images: ReturnType<typeof useImages> }) {
  const { authToken } = useWorkbench();
  const { source, status, busy } = useAIConnection();
  const [text, type] = useState('');
  const [state, set] = useState<State>('draft');
  const [error, warn] = useState('');
  const [answer, receive] = useState<TableAnswer>();
  const [approved, approve] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const view = useRef<HTMLDivElement>(null);
  const prompt = (chat?.draft ?? text).trim();
  const hasImages = images.items.length > 0;
  const file = onFile && fileCommand(prompt);
  const limit = queryLimit(table?.cells ?? [''], prompt);
  const unavailable = source === 'local' || !status?.[source] ? 'Chọn nguồn OpenAI đã kết nối để gửi.' :
    hasImages && !status.vision ? messages.vision_unavailable : limit;
  const disabled = !!unavailable || !!busy || images.busy || !prompt || (!table && !hasImages);
  const waiting = state === 'waiting';
  const rows = table?.rows;
  useLayoutEffect(() => {
    // Any change invalidates both a pending confirmation and an already returned plan.
    set(last => chat || last === 'draft' ? 'draft' : 'stale');
    receive(undefined); approve(false);
    return () => { pending.current?.abort(); pending.current = null; };
  }, [rows, images.items, status, source, authToken, busy, chat?.draft]);
  const onWaiting=chat?.onWaiting;
  useLayoutEffect(()=>{
    if(!waiting||!onWaiting)return;
    onWaiting(true);
    return ()=>onWaiting(false);
  },[waiting,onWaiting]);
  useLayoutEffect(() => {
    if (!chat && state !== 'draft') view.current?.scrollIntoView({ block: 'nearest' });
  }, [state,!!chat]);
  function cancel() {
    pending.current?.abort(); pending.current = null; set('stopped');
  }
  async function send() {
    if (disabled || source === 'local' || state !== 'review' || pending.current) return;
    const photos = images.items.map(item => item.image);
    const query: TableQuery | ImageQuery = table ? {
      source, mode: table.mode, prompt, app: table.document.app, doctype: table.document.doctype,
      document_id: table.document.documentId, table: table.table, column: table.column,
      first_row: table.first, cells: table.cells, ...(photos.length ? { images: photos } : {}),
    } : { source, mode: 'ask', prompt, images: photos };
    const controller = new AbortController();
    pending.current = controller;
    set('waiting');
    try {
      const result = await aiRequest(authToken, 'table', 'POST', controller.signal, query);
      if (controller.signal.aborted) return;
      const parsed=tableAnswer(result,query);
      if(chat){
        chat.onAnswer(prompt,parsed.answer,parsed.events.map(e=>tools[e.tool]));
        return;
      }
      receive(parsed);
      set('ready');
    } catch (err) {
      if (controller.signal.aborted) return;
      const code = (err as Error).message;
      warn(Object.hasOwn(messages, code) ? messages[code] : 'Yêu cầu không thành công. Kiểm tra quyền, kết nối và vùng chọn. Chưa áp dụng thay đổi.');
      set('failed');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }
  const edits = (answer?.proposal ?? []).filter(edit => table && edit.value !== table.cells[edit.row - table.first]);
  function apply() {
    if (!table || table.mode === 'ask' || state !== 'ready' || !approved || !edits.length || disabled) return;
    const next = [...table.rows];
    for (const edit of edits) next[edit.row - 1] = { ...next[edit.row - 1], [table.column]: edit.value };
    set('draft'); receive(undefined); approve(false);
    table.apply(next);
  }
  return <div className="ovf-ai-remote" {...(!chat&&!waiting && images.handlers)}>
    {!chat&&<textarea className="control" rows={3} aria-label="Yêu cầu OpenAI" value={text} disabled={waiting}
      placeholder={table ? table.mode === 'ask' ? 'Hỏi về vùng đã chọn…' : 'Mô tả cách sửa hoặc trích dữ liệu từ ảnh…' : 'Bạn muốn hỏi gì về ảnh?'}
      onChange={e => { type(e.target.value); set('draft'); receive(undefined); approve(false); }} />}
    {!chat&&!waiting && <Images state={images} />}
    {chat ? (!waiting&&state!=='review'&&<div className="ovf-photo-action">
      <small>{source==='local'
        ? status?.personal||status?.organization?'Ảnh chưa gửi. Chọn nguồn OpenAI ở phía trên.':'Ảnh chưa gửi. Mở “Kết nối AI” để thiết lập OpenAI cho ảnh.'
        : unavailable??('OpenAI · '+status?.model)}</small>
      {!unavailable&&<button type="button" ref={chat.review} disabled={disabled} onClick={()=>set('review')}>Xem dữ liệu gửi</button>}
    </div>) : <>
    <small>{unavailable ?? ('OpenAI · ' + status?.model + (hasImages ? ' · ' + images.items.length + ' ảnh' : ''))}</small>
    {file && onFile ? <Button onClick={() => onFile(file)}>Xem trước tệp {file.toUpperCase()}</Button> :
    !waiting && state !== 'review' && <Button disabled={disabled} onClick={() => { set('review'); receive(undefined); approve(false); }}>Xem dữ liệu gửi</Button>}
    </>}
    <div ref={view} aria-live="polite">
      {state === 'review' && <div className="ovf-ai-review">
        <strong>Gửi tới OpenAI · {status?.model}</strong>
        <small>{source === 'personal' ? 'Chi phí tính vào khóa cá nhân.' : 'Tổ chức chi trả qua OpenViet ID.'} Kiểm tra nội dung trước khi gửi.</small>
        <p>{prompt}</p>
        {table && <>
          <small>OpenViet kiểm tra quyền theo {table.document.app} / {table.document.doctype} / {table.table} / {table.column}
            {table.document.documentId ? ' · ' + table.document.documentId : ' · Phiếu mới'}.</small>
          <strong>{table.cells.length} ô gửi kèm · Dòng {table.first}–{table.first + table.cells.length - 1}</strong>
          <ol start={table.first}>{table.cells.map((cell,i) => <li key={i}>{cell || '(ô trống)'}</li>)}</ol>
        </>}
        {hasImages && <small>Gửi toàn bộ {images.items.length} ảnh đính kèm. Có thể gỡ từng ảnh ở phía trên.</small>}
        <div><Button onClick={() => set('draft')}>Hủy</Button>
          <Button type="primary" disabled={disabled} onClick={send}>Gửi OpenAI</Button></div>
      </div>}
      {waiting && <div role="status">Đang chờ máy chủ phản hồi… <Button onClick={cancel}>Dừng</Button></div>}
      {state === 'stopped' && <small>Đã dừng chờ. Yêu cầu đã gửi có thể vẫn phát sinh phí.</small>}
      {state === 'stale' && <small>Đầu vào hoặc kết nối đã thay đổi. Hãy kiểm tra lại trước khi gửi.</small>}
      {state === 'failed' && <small role="alert">{error}</small>}
      {answer && state === 'ready' && <>
        <p>{answer.answer}</p>
        {answer.events.length > 0 && <details><summary>Hoạt động · {answer.events.length} bước đã hoàn tất</summary>
          {answer.events.map(({tool}, index) => <small key={index}><IconCheckCircle /> {tools[tool]} · Hoàn tất</small>)}
        </details>}
        {table && edits.length > 0 && <>
          <div className="ovf-ai-changes" tabIndex={0} role="region" aria-label="Đề xuất OpenAI">
            {edits.map(({row,value}) => <div key={row}>
              <small>Dòng {row}</small><del>{table.cells[row - table.first] || '(ô trống)'}</del>
              <IconArrowRight /><ins>{value || '(ô trống)'}</ins>
            </div>)}
          </div>
          <label><input type="checkbox" checked={approved} onChange={e => approve(e.target.checked)} /> Tôi đã kiểm tra {edits.length} ô thay đổi</label>
          <Button long type="primary" disabled={!approved || disabled} onClick={apply}>Áp dụng vào bản nháp</Button>
        </>}
      </>}
    </div>
  </div>;
}
