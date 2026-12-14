import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { IconApps, IconList, IconEdit, IconCloud, IconFolder, IconFile, IconArrowRight, IconArrowUp, IconDelete, IconLaunch, IconRobot } from '@arco-design/web-react/icon';
import { StoreSectionContext } from './Store';
import { useWorkbench } from '../WorkbenchContext';
import { trainNavigator, type Destination } from '../navigationModel';
import { useWorkHome } from './WorkHome';
import { Images, useImages } from './AssistantImages';
import { RemoteTable } from './RemoteTable';
import { GatewayChat } from './GatewayChat';
import { ConnectionBar } from './AIConnection';
import { TableShortcuts, useTableSlot } from './TableAssistant';

interface Turn {
  text: string;
  message: string;
  options?: string[];
}

const Conversation = React.createContext<ReturnType<typeof useConversation> | null>(null);
function useConversation() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  return { turns, setTurns, draft, setDraft };
}

export function AssistantSession({ children }: React.PropsWithChildren) {
  return <Conversation.Provider value={useConversation()}>{children}</Conversation.Provider>;
}

export function AssistantPanel({rail = false}: {rail?: boolean} = {}) {
  const { commands, activePanelId, workspace, workspaceApp, metadata } = useWorkbench();
  const { active } = useWorkHome();
  const section = React.useContext(StoreSectionContext);
  const table = useTableSlot();
  const images = useImages();
  const photo = images.items.length > 0;
  const [chat,setChat]=useState(false);
  const model = useMemo(() => trainNavigator(commands.list()), [commands]);
  const local = useConversation();
  const { turns, setTurns, draft, setDraft } = React.useContext(Conversation) ?? local;
  const input = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active && !rail && activePanelId === 'assistant') input.current?.focus({preventScroll:true});
  }, [activePanelId, active, rail, !!table]);
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [turns]);

  function reply(turn: Turn) {
    setTurns(previous => [...previous.slice(-15), turn]);
    setDraft('');
  }
  function open(text: string, target: Destination) {
    // Resolve again against the current registry, including after a service refresh.
    const current = model.targets.find(item => item.id === target.id);
    if (!current || !commands.execute(current.id)) {
      reply({ text, message: 'Ứng dụng này hiện không khả dụng.' });
      return;
    }
    reply({ text, message: current.external
      ? 'Đã yêu cầu mở ' + current.label + ' trong tab mới.'
      : 'Đã chuyển đến ' + current.label + '.' });
  }
  function submit() {
    const text = draft.trim();
    if (!text) return;
    const result = model.predict(text);
    if (result.automatic) return open(text, result.options[0]);
    reply({
      text,
      message: result.message ?? (result.options.length ? 'Bạn muốn mở mục nào?' :
        'Chưa tìm thấy đích phù hợp. Hãy nhập tên ứng dụng hoặc phân hệ đang có trong tổ chức.'),
      options: result.options.map(item => item.id),
    });
    input.current?.focus();
  }
  function reuse(text: string) {
    setDraft(text);
    input.current?.focus();
  }
  const phrase = React.useDeferredValue(draft.trim());
  const matches = useMemo(() => phrase.length >= 2 ? model.predict(phrase).options.slice(0, 3) : [], [model, phrase]);
  const targets = model.targets;
  const inWorkspace = (item: Destination) => item.id.startsWith('domain:' + workspace?.id + ':');
  const nearby = targets.filter(t => inWorkspace(t) || (t.id.startsWith('workspace:') && t.id !== 'workspace:' + workspace?.id));
  const suggestions = [
    ...nearby.filter(inWorkspace),
    ...nearby.filter(t => !inWorkspace(t)).slice(0, workspace ? 1 : 3),
    ...targets.filter(t => (t.id === 'nav:work' && section?.path !== '/work') || (t.id === 'nav:cloud' && section?.path !== '/cloud')),
    ...targets.filter(t => t.id.startsWith('app:') && t.id !== 'app:' + workspaceApp),
    ...targets.filter(t => t.id === 'workbench:reports' || t.id === 'workbench:notifications-jobs'),
    ...targets.filter(t => t.id.startsWith('doctype:')),
  ].slice(0, 5);
  const scope = section?.title || workspace?.title || metadata.getApps().find(app => app.id === workspaceApp)?.label;
  const example = suggestions[0]?.label ?? 'báo cáo';
  const ambiguous = (label: string) => targets.filter(t => t.label === label).length > 1;

  function option(item: Destination) {
    const Glyph = item.id === 'nav:work' ? IconList : item.id === 'nav:cloud' ? IconCloud : item.id.startsWith('app:') ? IconApps
      : item.id.startsWith('workspace:') ? IconFolder : IconFile;
    return <button type="button" className="ovf-ai-option" aria-label={rail ? "Đi tới " + item.label + " bằng AI" : undefined} key={item.id} onClick={() => open('Mở ' + item.label, item)}>
      <Glyph /><span>{item.label}{ambiguous(item.label) && <small>{item.group}</small>}</span>
      {item.external ? <IconLaunch aria-label="Tab mới" /> : <IconArrowRight />}
    </button>;
  }

  if (!active) return null;
  if (table) return table;
  return <>
    {rail && !photo && <div className="ov-chat-modes">
      <button type="button" aria-pressed={!chat} onClick={()=>setChat(false)}>Lệnh nhanh</button>
      <button type="button" aria-pressed={chat} onClick={()=>setChat(true)}>Trò chuyện</button>
    </div>}
    {rail && chat && !photo ? <GatewayChat/> : <section className="ovf-ai" aria-label="Trợ lý điều hướng" {...(!photo && images.handlers)}>
    <header className="ovf-ai-head">{!rail && <span><IconRobot /> {scope || "Điều hướng ứng dụng"}</span>}
      {turns.length > 0 && <Button type="text" icon={<IconDelete />} aria-label="Xóa lịch sử lệnh"
        onClick={() => { setTurns([]); input.current?.focus(); }} />}
    </header>
    <ConnectionBar table={photo} />
    <TableShortcuts />
    {photo ? <div className="ovf-ai-scroll"><RemoteTable images={images} /></div> : <>
    <div className="ovf-ai-history ovf-ai-scroll" ref={history} role="log" aria-live="polite">
      {!turns.length && <>
        {scope && rail && <small>{scope}</small>}
        <h2>Bạn muốn mở gì?</h2>
        <p>Thử “Mở {example}” hoặc chọn lối tắt.</p>
        {!matches.length && <div className="ovf-ai-options">{suggestions.map(option)}</div>}
      </>}
      {turns.map((turn, index) => <div key={index} className="ovf-ai-turn">
        <div><button type="button" title="Sửa và dùng lại lệnh" onClick={() => reuse(turn.text)}>{turn.text} <IconEdit /></button></div>
        <p>{turn.message}</p>
        {!matches.length && index === turns.length - 1 && turn.options?.length ? <div className="ovf-ai-options">
          {model.targets.filter(item => turn.options?.includes(item.id)).map(option)}
        </div> : null}
      </div>)}
    </div>
    {matches.length > 0 && <div className="ovf-ai-options ovf-ai-matches" aria-label="Gợi ý theo lệnh">
      <small>Đi tới</small>{matches.map(option)}
    </div>}
    <form className="ovf-ai-compose" onSubmit={e => { e.preventDefault(); submit(); }}>
      <textarea id="ovf-ai-command" aria-label="Nhập lệnh AI" value={draft} ref={input} rows={2}
        maxLength={300} placeholder="Nhập lệnh để chuyển màn hình…" autoComplete="off"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'ArrowUp' && !draft && turns.length && !event.nativeEvent.isComposing) {
            event.preventDefault();
            reuse(turns[turns.length - 1].text);
          }
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }} />
      <Images state={images} />
      <footer><small>Xử lý trên thiết bị</small>
        <Button htmlType="submit" type="primary" shape="circle" disabled={!draft.trim()}
          aria-label="Gửi lệnh" icon={<IconArrowUp />} />
      </footer>
    </form></>}
  </section>}
  </>;
}
