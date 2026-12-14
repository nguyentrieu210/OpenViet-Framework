import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconRight } from '@arco-design/web-react/icon';
import { AssistantPanel } from './AssistantPanel';

const lobby = '00000000-0000-0000-0000-000000000000';
type RailState = {
  panel:'ai'|'chat'|null;
  bubble:boolean;
  point?:{x:number;y:number};
  room:string;
};
function restore(key:string):RailState {
  const empty:RailState={panel:null,bubble:false,room:lobby};
  if(!key)return empty;
  try{
    const saved=JSON.parse(localStorage.getItem(key)??'null');
    if(!saved)return empty;
    const {panel,bubble,room,point}=saved;
    return {
      panel:panel==='ai'||panel==='chat'?panel:null,bubble:bubble===true,
      room:typeof room==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(room)?room:lobby,
      point:Number.isFinite(point?.x)&&Number.isFinite(point?.y)?{x:point.x,y:point.y}:undefined,
    };
  }catch{return empty;}
}

// Only store layout choices. Panel drafts stay in the mounted account scope.
export function useAssistantRail(scope:string) {
  const key=scope?'ovf:side:v1:'+scope:'';
  const [layout,setLayout]=useState(()=>({key,value:restore(key)}));
  const value=layout.key===key?layout.value:restore(key);
  if(layout.key!==key)setLayout({key,value});
  const update=useCallback((patch:Partial<RailState>)=>{
    setLayout(old=>old.key===key?{key,value:{...old.value,...patch}}:old);
  },[key]);
  useEffect(()=>{
    if(!key||layout.key!==key)return;
    try{localStorage.setItem(key,JSON.stringify(layout.value));}catch{/* session only */}
  },[key,layout]);
  const [media] = useState(() => window.matchMedia('(max-width: 1099px)'));
  const [compact, setCompact] = useState(media.matches);
  const [requests, setRequests] = useState(0);
  const host = useRef<HTMLElement>(null);
  const visible=value.panel==='ai';
  const activated=useRef('');
  if(visible)activated.current=key;
  useEffect(() => {
    const resize = () => setCompact(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, [media]);
  const open = useCallback(() => {
    setRequests(count => count + 1);
    update({panel:'ai'});
  }, [update]);
  useLayoutEffect(() => {
    const panel = host.current;
    if (requests && visible && panel) (panel.querySelector<HTMLElement>('#ovf-ai-command, #ovf-chat-input') ?? panel).focus({preventScroll:true});
  }, [visible, requests]);
  const close = useCallback(() => {
    update({panel:null});
    document.getElementById('workbench-main')?.focus({preventScroll:true});
  }, [update]);
  return { host, open, close, compact, activated: !!key && activated.current===key, visible, value, update };
}

export function AssistantRail({ rail }: { rail: ReturnType<typeof useAssistantRail> }) {
  const { compact, visible, host, close } = rail;
  useEffect(() => {
    if (!compact || !visible) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !host.current?.contains(event.target) &&
          !event.target.closest('dialog, .arco-trigger-popup, .wh-utilities')) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [compact, visible, host, close]);
  if (!rail.activated) return null;
  return <aside ref={host} hidden={!visible} className="ovf-assistant-rail" aria-label="OpenViệt AI" tabIndex={-1}>
    <header>
      <strong>OpenViệt AI</strong>
      <button type="button" aria-label="Thu gọn trợ lý" title="Thu gọn trợ lý" onClick={close}><IconRight /></button>
    </header>
    <AssistantPanel rail />
  </aside>;
}
