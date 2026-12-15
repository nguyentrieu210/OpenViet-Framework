import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { IconLeft, IconBook, IconSearch, IconImage, IconAttachment, IconLink, IconCopy, IconRefresh, IconClose, IconApps, IconList, IconEdit, IconCloud, IconFolder, IconFile, IconArrowRight, IconArrowUp, IconDelete, IconLaunch, IconRobot } from '@arco-design/web-react/icon';
import { StoreSectionContext } from './Store';
import { useWorkbench } from '../WorkbenchContext';
import { trainNavigator, type Destination } from '../navigationModel';
import { useWorkHome } from './WorkHome';
import { Images, useImages } from './AssistantImages';
import { RemoteTable } from './RemoteTable';
import { safeTool,title,type Tool,type Hit } from '../assistantTools';
import { interpret, taskSummary, type Turn } from '../assistantIntent';
import { useGateway } from './GatewayChat';
import { ConnectionBar } from './AIConnection';
import { TableShortcuts, useTableSlot } from './TableAssistant';

import type {DocumentInput} from '../readAttachment';
const ChatText=React.lazy(()=>import('./ChatText'));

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
  const { commands, queryMap, activePanelId, workspace, workspaceApp, metadata, authToken } = useWorkbench();
  const home = useWorkHome();
  const {active}=home;
  const drive=React.useContext(DriveSearch);
  const section = React.useContext(StoreSectionContext);
  const table = useTableSlot();
  const images = useImages();
  const photo = images.items.length > 0;
  const reviewPhoto=useRef<HTMLButtonElement>(null);
  const [sendingPhoto,setSendingPhoto]=useState(false);
  const model = useMemo(() => trainNavigator(commands.list()), [commands]);
  const local = useConversation();
  const { turns:all, setTurns, draft, setDraft } = React.useContext(Conversation) ?? local;
  const [web,setWeb]=useState(false);
  const [doc,setDoc]=useState<DocumentInput>();
  const [loadingDoc,loadDoc]=useState(false);
  const [fileError,setFileError]=useState('');
  const [review,setReview]=useState(false);
  const [copied,mark]=useState<Turn>();
  const file=useRef<HTMLInputElement>(null);
  const attached=photo||!!doc;
  const taskRequest=useRef<AbortController|null>(null);
  const [activity,setActivity]=useState<Turn>();
  const reading=!!activity;
  const processing=reading||sendingPhoto||images.busy||loadingDoc;
  const gateway=useGateway(rail,all,setTurns,setDraft,attached||processing);
  const cloud=rail&&!gateway.privateKey;
  const sharedPhoto=photo&&cloud;
  const pane=rail&&gateway.pane;
  useEffect(()=>{setReview(false);},[doc,draft,images.items,cloud,authToken]);
  useEffect(()=>{if(!cloud||photo)setWeb(false);},[cloud,photo]);
  async function pickDocument(item:File){
    loadDoc(true);setFileError('');setWeb(false);
    try{
      const {readDocument}=await import('../readAttachment');
      setDoc(await readDocument(item));
    }catch{setFileError('Không đọc được tệp. Chọn PDF có chữ, Word, Excel hoặc tệp văn bản tối đa 10 MiB.');}
    finally{loadDoc(false);}
  }
  async function analyze(){
    if(!review||!draft.trim()||busy||!cloud)return;
    const request=doc?{kind:'file' as const,name:doc.name,excerpt:doc.excerpt}:
      sharedPhoto?{kind:'image' as const,images:images.items.map(t=>t.image)}:null;
    if(!request)return;
    follow.current=true;setReview(false);
    if(await gateway.analyze(draft.trim(),request)){
      images.clear();setDoc(undefined);
      requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
    }
  }
  const busy=gateway.busy||processing;
  useEffect(()=>{
    setActivity(undefined);
    return ()=>{taskRequest.current?.abort();taskRequest.current=null;};
  },[authToken]);
  const live=activity??gateway.live;
  const turns=live?[...gateway.visible,live]:gateway.visible;
  const input = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (active && !rail && activePanelId === 'assistant') input.current?.focus({preventScroll:true});
  }, [activePanelId, active, rail, !!table]);
  useEffect(() => {
    if (history.current && follow.current) history.current.scrollTop = history.current.scrollHeight;
  }, [all,busy,gateway.error,live,pane]);
  const back=useRef<HTMLButtonElement>(null);
  const wasOpen=useRef(false);
  useEffect(()=>{
    if(pane)back.current?.focus({preventScroll:true});
    else if(wasOpen.current)input.current?.focus({preventScroll:true});
    wasOpen.current=!!pane;
  },[pane]);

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
  async function runTools(text:string,tools:Tool[],confirmed?:Turn){
    if(busy||taskRequest.current||!tools.length||tools.length>5||
      !tools.every(t=>safeTool(t,!confirmed)))return;
    const request=new AbortController();
    taskRequest.current=request;
    const steps:string[]=[], results:string[]=[], options:string[]=[];
    let hits:Hit[]|undefined;
    if(confirmed)setTurns(old=>old.filter(t=>t!==confirmed));
    setDraft('');gateway.resetError();
    try{
      for(const tool of tools){
        if(request.signal.aborted)break;
        const label=title(tool);
        setActivity({text,message:results.join('\n\n'),steps:[...steps,'◌ '+label]});
        try{
          const signal=AbortSignal.any([request.signal,AbortSignal.timeout(12000)]);
          if(tool.name==='work_summary'){
            if(!authToken||!model.targets.some(t=>t.id==='nav:work'))throw Error();
            results.push(await taskSummary(authToken,signal));options.push('nav:work');
          }else if(tool.name==='unread_notifications'){
            if(home.notificationError||!home.notifications)throw Error();
            results.push('Có '+home.unread+' thông báo chưa đọc trong '+home.notifications.length+' thông báo gần nhất.');
            options.push('workbench:notifications-jobs');
          }else{
            if(!queryMap){steps.push('· Hãy mở bản đồ OpenViệt GIS trong Framework trước.');continue;}
            const result=await queryMap(tool,signal);
            results.push(result.message);
            if(result.hits)hits=result.hits;
          }
          steps.push('✓ '+label);
        }catch{
          if(!request.signal.aborted)steps.push('× '+label+' · '+(tool.name==='work_summary'||tool.name==='unread_notifications'?'Chưa đọc được dữ liệu.':'Kiểm tra phiên GIS và phiên bản ứng dụng.'));
        }
      }
      if(taskRequest.current===request)reply({text,message:results.join('\n\n'),steps,options,hits});
    }finally{
      if(taskRequest.current===request){taskRequest.current=null;setActivity(undefined);}
    }
  }
  function stop(){
    if(!taskRequest.current)return gateway.stop();
    taskRequest.current.abort();taskRequest.current=null;
    if(activity)reply({...activity,steps:[...(activity.steps??[]).slice(0,-1),'Đã dừng']});
    setActivity(undefined);
  }
  async function submit() {
    const text=draft.trim();
    if(!text||busy||taskRequest.current)return;
    follow.current=true;
    if(doc||sharedPhoto){setReview(true);return;}
    if(photo){
      // Enter can only preview the current attachments. Never fall through to text chat.
      reviewPhoto.current?.click();
      return;
    }
    if(/^sửa thuộc tính(?:\s|$)/iu.test(text)){
      const match=/^sửa thuộc tính\s+(.+?)\s+thành\s+(.+)$/iu.exec(text);
      const tool:Tool={name:'propose_attribute',query:match?JSON.stringify([match[1].trim(),match[2].trim()]):''};
      if(!safeTool(tool,true))return reply({text,message:'Nhập “Sửa thuộc tính Tên thành Khu A”. Mỗi phần tối đa 256 ký tự.'});
      return runTools(text,[tool]);
    }
    if(web&&cloud){await gateway.analyze(text,{kind:'web'});return;}
    if(intent.kind==='tools'&&intent.tools.some(t=>!safeTool(t)))return reply({text,message:'Tên hoặc mã cần tìm dài tối đa 120 ký tự.'});
    gateway.resetError();
    switch(intent.kind){
      case 'tools': await runTools(text,intent.tools);break;
      case 'memory': gateway.openMemory();setDraft('');break;
      case 'remember': {
        setDraft('');setActivity({text:'Ghi nhớ',message:'Đang lưu…'});
        const message=await gateway.remember(intent.note);
        setActivity(undefined);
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
  const phrase = React.useDeferredValue(!attached&&!web&&(intent.kind==='local'||intent.kind==='open')?draft.trim():'');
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
  const clearChat=turns.length>0&&<Button type="text" icon={<IconDelete />} aria-label="Xóa trò chuyện" title="Xóa trò chuyện" disabled={busy}
    onClick={()=>{images.clear();setDoc(undefined);void gateway.clear();}}>{rail?'Xóa trò chuyện':null}</Button>;
  const examples=photo?['Mô tả ảnh','Đọc văn bản trong ảnh','Trích xuất bảng']:queryMap?['Liệt kê lớp','Tìm đối tượng ','Đối tượng đang chọn']:['Tổng hợp việc và thông báo','Tìm tệp ','Ghi nhớ: '];
  return <>
    <section className="ovf-ai" aria-label="Trợ lý điều hướng" data-pane={pane||undefined}
      onKeyDown={e=>{
        if(pane&&e.key==='Escape'&&!e.defaultPrevented&&!e.nativeEvent.isComposing){
          e.preventDefault();gateway.closePane();
        }
      }}
      {...(!busy&&!doc&&!pane ? images.handlers : {
        onDragOver:(e:React.DragEvent)=>e.preventDefault(),onDrop:(e:React.DragEvent)=>e.preventDefault(),
      })}>
    <header className="ovf-ai-head" inert={processing}>
      {rail?gateway.actions:<><span><IconRobot /> {scope || "Điều hướng ứng dụng"}</span>{clearChat}</>}
    </header>
    {rail&&<div className="ov-gw-host" hidden={!pane}>
      {pane&&<div className="ov-gw-back">
        <button type="button" ref={back} aria-label="Quay lại trò chuyện" title="Quay lại trò chuyện" onClick={gateway.closePane}><IconLeft/></button>
        <strong>{{settings:'Cài đặt trò chuyện',history:'Lịch sử trò chuyện',memory:'Bộ nhớ'}[pane]}</strong>
      </div>}
      {gateway.controls}
      {pane==='settings'&&gateway.privateKey&&<div className="ov-gw-advanced">
        <strong>OpenAI cho ảnh và bảng</strong>
        <ConnectionBar table locked={busy}/>
      </div>}
      {pane==='settings'&&!attached&&clearChat}
      {pane&&gateway.error&&<small role="alert">{gateway.error}</small>}
      {pane&&gateway.warning&&!gateway.privateKey&&<small role="status">{gateway.warning}</small>}
    </div>}
    {!rail&&<ConnectionBar table={photo} locked={busy}/>}
    <TableShortcuts />
    <div className="ovf-ai-history ovf-ai-scroll" ref={history} role="log" aria-live="polite"
      onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<50;}}>
      {!turns.length && !doc && <>
        {rail?<div className="ov-ai-welcome">
          <h2>{photo?'Hỏi về ảnh':queryMap?'Hỏi về bản đồ':'Bạn muốn làm gì?'}</h2>
          <div className="ov-ai-examples">{examples.map((s,i)=>
            <button type="button" key={s} disabled={busy} aria-label={'Soạn lệnh '+s.trim()} onClick={()=>reuse(s)}>
              {i===0?(photo?<IconImage/>:<IconList/>):i===1?<IconSearch/>:<IconBook/>}
              <span>{s.replace(':','')}</span><IconArrowUp/>
            </button>)}</div>
        </div>:<>
          <h2>Bạn muốn mở gì?</h2>
          <p>{photo?'Nhập câu hỏi về ảnh.':'Thử “Mở '+example+'” hoặc chọn lối tắt.'}</p>
        </>}
        {!rail&&!photo&&!matches.length && <div className="ovf-ai-options">{suggestions.map(option)}</div>}
      </>}
      {turns.map((turn, index) => <div key={index} className="ovf-ai-turn">
        <div>{turn.attachment&&<small className="ov-gw-attachment">{turn.web?<IconLink/>:/^\d+ ảnh$/.test(turn.attachment)?<IconImage/>:<IconFile/>}{turn.attachment}</small>}{turn.photo&&<small>{turn.photo.count} ảnh · OpenAI</small>}<button type="button" disabled={busy} title="Sửa và dùng lại lệnh" onClick={() => reuse(turn.text)}>{turn.text} <IconEdit /></button></div>
        {turn.steps?.map((step,i)=><small className="ov-ai-step" key={i}>{step}</small>)}
        {turn.message&&((turn.source||turn.attachment)&&turn!==live?
          <React.Suspense fallback={<p>{turn.message}</p>}><ChatText text={turn.message} web={turn.web}/></React.Suspense>:<p>{turn.message}</p>)}
        {turn.sources&&<div className="ov-sources">{turn.sources.length?<><small>Nguồn</small>{turn.sources.map((link,i)=>
          <a key={i} target="_blank" rel="noopener noreferrer" href={link.url}>{i+1}. {link.title||link.url}</a>)}</>:<small>Chưa xác minh được nguồn web cho câu trả lời này.</small>}</div>}
        {turn!==live&&turn.message&&<div className="ov-turn-actions">
          <button type="button" title="Sao chép câu trả lời" aria-label="Sao chép câu trả lời" onClick={async()=>{
            try{await navigator.clipboard.writeText(turn.message);mark(turn);setTimeout(()=>mark(undefined),1600);}
            catch{setFileError('Trình duyệt chưa cho phép sao chép.');}
          }}>{copied===turn?'Đã chép':<IconCopy/>}</button>
          <button type="button" aria-label="Sửa câu hỏi" title="Sửa câu hỏi" disabled={busy} onClick={()=>reuse(turn.text)}><IconEdit/></button>
          {turn.source&&!attached&&<button type="button" title="Trả lời lại" aria-label="Trả lời lại" disabled={busy||!!draft} onClick={()=>{follow.current=true;void gateway.send(turn.text,turn);}}><IconRefresh/></button>}
        </div>}
        {!!turn.photo?.events.length&&<details className="ovf-photo-events"><summary>Hoạt động · {turn.photo.events.length} bước đã hoàn tất</summary>
          {turn.photo.events.map((event,i)=><small key={i}>✓ {event}</small>)}
        </details>}
        {turn.incomplete&&index!==turns.length-1&&<small>Phản hồi chưa hoàn tất</small>}
        {turn===gateway.live&&!turn.message&&!turn.steps&&<small className="ov-ai-pulse" role="status">Đang xử lý…</small>}
        {!attached&&index===turns.length-1&&turn.plan&&<div className="ov-ai-plan">
          {turn.plan.map((t,i)=><span key={i}>{i+1}. {title(t)}</span>)}
          <Button type="primary" disabled={busy} onClick={()=>void runTools(turn.text,turn.plan!,turn)}>Chạy {turn.plan.length} bước</Button>
          <Button disabled={busy} onClick={()=>setTurns(old=>old.map(t=>t===turn?{text:t.text,message:'Đã bỏ qua đề xuất.'}:t))}>Bỏ qua</Button>
        </div>}
        {!attached&&queryMap&&index===turns.length-1&&turn.hits?.map(h=><button type="button" key={h.key} className="ovf-ai-option"
          disabled={busy} onClick={()=>void runTools(h.action==='draft'?h.label:'Định vị '+h.label,[{name:h.action==='draft'?'open_draft':'focus_feature',query:h.key}])}>
          <IconLaunch/><span>{h.label}</span></button>)}
        {!attached && !matches.length && index === turns.length - 1 && turn.options?.length ? <div className="ovf-ai-options">
          {turn.options.map(id=>model.targets.find(t=>t.id===id)).filter((t):t is Destination=>!!t).map(option)}
        </div> : null}
      </div>)}
      {fileError&&<small role="alert">{fileError}</small>}
      {gateway.stopped&&<small role="status">Đã dừng</small>}
      {gateway.error&&<small role="alert">{gateway.error}</small>}
      {gateway.warning&&!gateway.privateKey&&<small role="status">{gateway.warning}</small>}
    </div>
    {matches.length > 0 && <div className="ovf-ai-options ovf-ai-matches" aria-label="Gợi ý theo lệnh">
      <small>Đi tới</small>{matches.map(option)}
    </div>}
    <form className="ovf-ai-compose" data-photo={attached||undefined} data-image={sharedPhoto||undefined} onSubmit={e => { e.preventDefault(); void submit(); }}>
      {doc&&<div className="ov-doc"><strong>{doc.name}</strong><button type="button" disabled={busy} aria-label="Gỡ tài liệu" onClick={()=>setDoc(undefined)}><IconClose/></button></div>}
      <textarea id="ovf-ai-command" aria-label="Nhập lệnh AI" value={draft} ref={input} readOnly={busy} rows={2}
        maxLength={6000} placeholder={doc?'Hỏi về tài liệu…':web?'Tìm trên web…':photo?"Hỏi về ảnh đính kèm…":rail?"Hỏi hoặc giao việc…":"Nhập lệnh để chuyển màn hình…"} autoComplete="off"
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
      <footer>
        {cloud&&!attached&&<>
          <input ref={file} hidden aria-label="Chọn tài liệu" type="file" accept=".pdf,.xlsx,.docx,.csv,.tsv,.md,.txt,.json" onChange={e=>{
            const item=e.target.files?.[0];e.target.value='';if(item)void pickDocument(item);
          }}/>
          <button type="button" title="Đính kèm PDF, Word, Excel hoặc văn bản" aria-label="Đính kèm tài liệu" disabled={busy} onClick={()=>file.current?.click()}><IconAttachment/></button>
        </>}
        {!doc&&<Images state={images} compact={rail} locked={busy}/>}
        {cloud&&!attached&&<button type="button" className="ov-web" aria-label="Tìm trên web" aria-pressed={web} title="Tìm trên web có nguồn" disabled={busy} onClick={()=>{setWeb(!web);input.current?.focus();}}><IconLink/> Web</button>}
        {loadingDoc&&<small>Đang đọc tệp…</small>}
        {gateway.live||activity?.steps?<Button type="primary" shape="circle" aria-label="Dừng" title="Dừng" onClick={stop}>■</Button>:
          attached&&cloud&&!review?<Button htmlType="submit" type="primary" shape="circle" disabled={busy||!draft.trim()}
            aria-label="Xem dữ liệu gửi" title="Xem dữ liệu gửi" icon={<IconArrowUp />}/>:
          !attached&&<Button htmlType="submit" type="primary" shape="circle" disabled={busy||!draft.trim()}
          aria-label="Gửi lệnh" icon={<IconArrowUp />} />}
      </footer>
      {(sharedPhoto||doc)&&review&&!gateway.live&&<div className="ov-preview">
        {doc?.truncated&&<small>Đã rút gọn. AI chỉ nhận phần trích hiển thị dưới đây.</small>}
        <div className="ovf-ai-review">
          <strong>Xác nhận gửi · 1 lượt</strong>
          {doc?<pre>{doc.excerpt}</pre>:<small>{images.items.length} ảnh đính kèm · Kiểm tra thông tin riêng tư trước khi gửi.</small>}
          <div><Button size="small" onClick={()=>setReview(false)}>Hủy</Button>
            <Button type="primary" size="small" disabled={busy} onClick={()=>void analyze()}>Gửi OpenViệt Cloud</Button></div>
        </div>
      </div>}
      {photo&&!sharedPhoto&&<RemoteTable images={images} chat={{draft,review:reviewPhoto,onWaiting:setSendingPhoto,
        onAnswer:(text,message,events)=>{
          follow.current=true;
          reply({text,message,photo:{count:images.items.length,events}});
          images.clear();
          requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
        }}}/>}
    </form>
    {rail&&<small className="ov-gw-status">{cloud?'OpenViệt Cloud':gateway.vendor+' · API cá nhân'}
      {cloud&&gateway.usage&&<span> · Còn {gateway.usage.remaining}/{gateway.usage.limit} lượt</span>}
    </small>}
  </section>
  </>;
}
