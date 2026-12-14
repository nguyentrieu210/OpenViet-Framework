import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { IconApps, IconList, IconEdit, IconCloud, IconFolder, IconFile, IconArrowRight, IconArrowUp, IconDelete, IconLaunch, IconRobot } from '@arco-design/web-react/icon';
import { StoreSectionContext } from './Store';
import { useWorkbench } from '../WorkbenchContext';
import { trainNavigator, type Destination } from '../navigationModel';
import { useWorkHome } from './WorkHome';
import { Images, useImages } from './AssistantImages';
import { RemoteTable } from './RemoteTable';
import { interpret, taskSummary, type Turn } from '../assistantIntent';
import { useGateway } from './GatewayChat';
import { ConnectionBar } from './AIConnection';
import { TableShortcuts, useTableSlot } from './TableAssistant';

export const DriveSearch = React.createContext<{query?:{text:string}; search:(text?:string)=>void}>({search:()=>{}});

const Conversation = React.createContext<ReturnType<typeof useConversation> | null>(null);
function useConversation() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  return { turns, setTurns, draft, setDraft };
}

export function AssistantSession({ children }: React.PropsWithChildren) {
  const [query,setQuery]=useState<{text:string}>();
  const search=React.useCallback((text?:string)=>setQuery(text ? {text} : undefined),[]);
  return <Conversation.Provider value={useConversation()}><DriveSearch.Provider value={{query,search}}>{children}</DriveSearch.Provider></Conversation.Provider>;
}

export function AssistantPanel({rail = false}: {rail?: boolean} = {}) {
  const { commands, activePanelId, workspace, workspaceApp, metadata, authToken } = useWorkbench();
  const home = useWorkHome();
  const {active}=home;
  const drive=React.useContext(DriveSearch);
  const section = React.useContext(StoreSectionContext);
  const table = useTableSlot();
  const images = useImages();
  const photo = images.items.length > 0;
  const model = useMemo(() => trainNavigator(commands.list()), [commands]);
  const local = useConversation();
  const { turns:all, setTurns, draft, setDraft } = React.useContext(Conversation) ?? local;
  const gateway=useGateway(rail,all,setTurns,setDraft);
  const taskRequest=useRef<AbortController|null>(null);
  const [reading,setReading]=useState(false);
  const busy=gateway.busy||reading;
  useEffect(()=>{
    setReading(false);
    return ()=>{taskRequest.current?.abort();taskRequest.current=null;};
  },[authToken]);
  const turns=gateway.visible;
  const input = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active && !rail && activePanelId === 'assistant') input.current?.focus({preventScroll:true});
  }, [activePanelId, active, rail, !!table]);
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [all,busy,gateway.error]);

  function reply(turn: Turn) {
    setTurns(previous => [...previous.slice(-39), turn]);
    setDraft('');
  }
  function open(text: string, target: Destination) {
    // Resolve again against the current registry, including after a service refresh.
    const current = model.targets.find(item => item.id === target.id);
    if (!current || !commands.execute(current.id)) {
      reply({ text, message: 'Ứng dụng này hiện không khả dụng.' });
      return;
    }
    reply({ text, destination:current.id, message: current.external
      ? 'Đã yêu cầu mở ' + current.label + ' trong tab mới.'
      : 'Đã chuyển đến ' + current.label + '.' });
  }
  const intent=interpret(draft.trim(),model,turns);
  async function submit() {
    const text=draft.trim();
    if(!text||busy||taskRequest.current)return;
    gateway.resetError();
    switch(intent.kind){
      case 'tasks': {
        if(!authToken||!model.targets.some(t=>t.id==='nav:work'))return reply({text,message:'Việc của tôi chưa khả dụng.'});
        const request=new AbortController();
        taskRequest.current=request;setReading(true);
        try {
          const message=await taskSummary(authToken,AbortSignal.any([request.signal,AbortSignal.timeout(12000)]));
          if(!request.signal.aborted)reply({text,message,options:['nav:work']});
        }catch{
          if(!request.signal.aborted)reply({text,message:'Chưa đọc được danh sách công việc. Hãy thử lại.'});
        }finally{
          if(taskRequest.current===request){taskRequest.current=null;setReading(false);}
        }
        break;
      }
      case 'unread':
        reply({text,message:home.notificationError||!home.notifications?'Chưa tải được thông báo.':
          'Có '+home.unread+' thông báo chưa đọc trong '+home.notifications.length+' thông báo gần nhất.',
          options:['workbench:notifications-jobs']});
        break;
      case 'memory': gateway.openMemory();setDraft('');break;
      case 'remember': {
        const message=await gateway.remember(intent.note);
        reply({text:'Ghi nhớ',message});break;
      }
      case 'search': {
        const id=intent.work?'nav:work':'nav:cloud';
        const target=model.targets.find(t=>t.id===id);
        if(!target||!commands.execute(id))return reply({text,message:'Không mở được mục tìm kiếm.'});
        if(intent.work){home.setQuery(intent.query);home.setFilter('');}
        else drive.search(intent.query);
        reply({text,destination:id,message:'Đã đặt bộ lọc “'+intent.query+'” trong '+(intent.work?'Việc của tôi':'Tệp của tôi')+'.'});
        break;
      }
      case 'open': return open(text,intent.item);
      case 'local': reply({text,message:intent.message,options:intent.options});break;
      case 'chat':
        if(rail)await gateway.send(text);
        else reply({text,message:'Chưa tìm thấy đích phù hợp. Hãy nhập tên ứng dụng hoặc phân hệ.'});
    }
    requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
  }
  function reuse(text: string) {
    setDraft(text);
    input.current?.focus();
  }
  const phrase = React.useDeferredValue(intent.kind==='local'||intent.kind==='open'?draft.trim():'');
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
  ].slice(0, 3);
  const scope = section?.title || workspace?.title || metadata.getApps().find(app => app.id === workspaceApp)?.label;
  const example = suggestions[0]?.label ?? 'báo cáo';
  const ambiguous = (label: string) => targets.filter(t => t.label === label).length > 1;

  function option(item: Destination) {
    const Glyph = item.id === 'nav:work' ? IconList : item.id === 'nav:cloud' ? IconCloud : item.id.startsWith('app:') ? IconApps
      : item.id.startsWith('workspace:') ? IconFolder : IconFile;
    return <button type="button" className="ovf-ai-option" aria-label={rail ? "Đi tới " + item.label + " bằng AI" : undefined} key={item.id} disabled={busy} onClick={() => open('Mở ' + item.label, item)}>
      <Glyph /><span>{item.label}{ambiguous(item.label) && <small>{item.group}</small>}</span>
      {item.external ? <IconLaunch aria-label="Tab mới" /> : <IconArrowRight />}
    </button>;
  }

  if (!active) return null;
  if (table) return table;
  return <>
    <section className="ovf-ai" aria-label="Trợ lý điều hướng" {...(!photo && images.handlers)}>
    <header className="ovf-ai-head">{!rail && <span><IconRobot /> {scope || "Điều hướng ứng dụng"}</span>}
      {turns.length > 0 && <Button type="text" icon={<IconDelete />} aria-label="Xóa trò chuyện" title="Xóa trò chuyện" disabled={busy}
        onClick={()=>void gateway.clear()} />}
    </header>
    {rail&&!photo&&gateway.controls}
    <ConnectionBar table={photo} />
    <TableShortcuts />
    {photo ? <div className="ovf-ai-scroll"><RemoteTable images={images} /></div> : <>
    <div className="ovf-ai-history ovf-ai-scroll" ref={history} role="log" aria-live="polite">
      {!turns.length && <>
        {scope && rail && <small>{scope}</small>}
        <h2>{rail?'Mình giúp gì cho bạn?':'Bạn muốn mở gì?'}</h2>
        <p>{rail?'Hỏi bất cứ điều gì, mở ứng dụng hoặc tìm tệp.':'Thử “Mở '+example+'” hoặc chọn lối tắt.'}</p>
        {rail&&<div className="ov-ai-examples">{['Tìm tệp ','Tóm tắt việc', 'Ghi nhớ: '].map(s=><button type="button" key={s} aria-label={'Soạn lệnh '+s.trim()} onClick={()=>reuse(s)}>{s.replace(':','')}</button>)}</div>}
        {!matches.length && <div className="ovf-ai-options">{suggestions.map(option)}</div>}
      </>}
      {turns.map((turn, index) => <div key={index} className="ovf-ai-turn">
        <div><button type="button" title="Sửa và dùng lại lệnh" onClick={() => reuse(turn.text)}>{turn.text} <IconEdit /></button></div>
        <p>{turn.message}</p>
        {!matches.length && index === turns.length - 1 && turn.options?.length ? <div className="ovf-ai-options">
          {turn.options.map(id=>model.targets.find(t=>t.id===id)).filter((t):t is Destination=>!!t).map(option)}
        </div> : null}
      </div>)}
      {busy&&<small role="status">Đang xử lý…</small>}
      {gateway.error&&<small role="alert">{gateway.error}</small>}
      {gateway.warning&&!gateway.privateKey&&<small role="status">{gateway.warning}</small>}
    </div>
    {matches.length > 0 && <div className="ovf-ai-options ovf-ai-matches" aria-label="Gợi ý theo lệnh">
      <small>Đi tới</small>{matches.map(option)}
    </div>}
    <form className="ovf-ai-compose" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <textarea id="ovf-ai-command" aria-label="Nhập lệnh AI" value={draft} ref={input} readOnly={busy} rows={2}
        maxLength={6000} placeholder={rail?"Hỏi hoặc giao việc…":"Nhập lệnh để chuyển màn hình…"} autoComplete="off"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'ArrowUp' && !draft && turns.length && !event.nativeEvent.isComposing) {
            event.preventDefault();
            reuse(turns[turns.length - 1].text);
          }
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submit();
          }
        }} />
      <Images state={images} />
      <footer><small>{!rail||!draft.trim()?'Tự động':intent.kind==='chat'?(gateway.privateKey?gateway.vendor:'OpenViệt Cloud'):intent.kind==='remember'?'Bộ nhớ':'Trên thiết bị'}</small>
        <Button htmlType="submit" type="primary" shape="circle" disabled={busy||!draft.trim()}
          aria-label="Gửi lệnh" icon={<IconArrowUp />} />
      </footer>
    </form></>}
  </section>
  </>;
}
