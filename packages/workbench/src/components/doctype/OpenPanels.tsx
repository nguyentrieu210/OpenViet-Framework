import {createContext,useContext,useEffect,useRef,useState} from 'react';
import type {DockviewApi} from 'dockview-react';
import {IconCheck, IconClose,IconCopy,IconFullscreen,IconUndo,IconQuestionCircle} from '@arco-design/web-react/icon';
import {showDetail} from './recordDetail';
import {useWorkbench} from '../../WorkbenchContext';

// Keep record labels out of persisted Dockview JSON.
export const recordNumbers=new WeakMap<object,string>();
function panelLabel(panel:DockviewApi['panels'][number]){
  const number=recordNumbers.get(panel.api);
  return number ? panel.title+' · '+number : panel.title;
}

// Store only panel descriptors in memory. Reopening never replaces other panels.
type ClosedPanel={id:string; title:string; component:string; params?:Record<string,unknown>};
const closedPanels=new WeakMap<DockviewApi,ClosedPanel[]>();
export const PanelDirectory=createContext(new Map<string,{app:string;api:DockviewApi}>());
export function OpenPanels({dock}:{dock:DockviewApi}){
  const {commands,workspaceApp,metadata}=useWorkbench();
  const directory=useContext(PanelDirectory);
  const other=[...directory.entries()].filter(([,entry])=>entry.app===workspaceApp&&entry.api!==dock);
  const history=(closedPanels.get(dock)??[]).filter(entry=>!dock.getPanel(entry.id));
  function close(panel:DockviewApi['panels'][number]){
    closedPanels.set(dock,[{id:panel.id,title:panel.title??'',component:'doctype',params:panel.params},...history]);
    panel.api.close();
  }
  function reopen(){
    if(!history.length)return;
    const [last,...rest]=history;
    closedPanels.set(dock,rest);
    const {detailFor, ...params} = last.params ?? {};
    const source=typeof detailFor==='string'?dock.getPanel(detailFor):undefined;
    const doc=metadata.getDocType(String(params.app),String(params.name));
    if (source && doc && typeof params.recordId==='string') {
      source.api.setActive();
      if(showDetail(dock,source.api,doc,{id:params.recordId}))return;
    }
    dock.addPanel({...last, params});
  }
  const selectPanel=(key:string,api:DockviewApi,id:string)=>{
    if(key.startsWith('app:'))commands.execute('nav:overview');
    else commands.execute(key);
    requestAnimationFrame(()=>api.getPanel(id)?.api.setActive());
  };
  const [,render]=useState(0);
  const [help,setHelp]=useState(false);
  const ref=useRef<HTMLDivElement>(null);
  const source=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    const sync=()=>render(n=>n+1);
    const listeners=[dock.onDidLayoutChange(sync),dock.onDidActivePanelChange(sync)];
    return ()=>listeners.forEach(item=>item.dispose());
  },[dock]);
  const open=()=>{
    const el=ref.current;
    if(!el||!source.current)return;
    if(el.matches(':popover-open')){el.hidePopover();return;}
    setHelp(false);render(n=>n+1);
    const rect=source.current.getBoundingClientRect();
    el.style.top= Math.min(rect.bottom+6,Math.max(8,window.innerHeight-390))+'px';
    el.style.right=Math.max(8,innerWidth-rect.right)+'px';
    el.showPopover();
    el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  };
  const run=(fn:()=>void)=>{ref.current?.hidePopover();fn();};
  return <>
    <button ref={source} type="button" className="doc-switch" onClick={open} title="Phiếu đang mở và bố cục" aria-label="Phiếu đang mở và bố cục" aria-haspopup="dialog">
      <IconCopy/><span>Đang mở</span><b>{dock.panels.length+other.reduce((n,[,entry])=>n+entry.api.panels.length,0)}</b>
    </button>
    <div ref={ref} popover="auto" className="doc-pop doc-window" role="dialog" aria-label="Phiếu đang mở"
      onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();run(()=>source.current?.focus());}}}>
      <strong>Đang mở</strong>
      {dock.panels.map(p=><div className="doc-window-row" key={p.id}>
        <button type="button" aria-pressed={p===dock.activePanel} onClick={()=>run(()=>p.api.setActive())}>
          {p===dock.activePanel?<IconCheck/>:<IconCopy/>}<span>{panelLabel(p)}</span>
        </button>
        {dock.panels.length>1&&p.id==='reports'&&<button type="button" aria-label={'Đóng '+panelLabel(p)} onClick={()=>run(()=>p.api.close())}><IconClose/></button>}
        {dock.panels.length>1&&(p.id.startsWith("record:")||p.id.startsWith("new:"))&&<button type="button" aria-label={'Đóng '+panelLabel(p)} onClick={()=>run(()=>close(p))}><IconClose/></button>}
      </div>)}
      {other.flatMap(([key,{api}])=>api.panels.map(p=>
        <div className="doc-window-row" key={key+'-'+p.id}>
          <button type="button" onClick={()=>run(()=>selectPanel(key,api,p.id))}><IconCopy/><span>{panelLabel(p)}</span></button>
        </div>))}
      <hr/>
      {history.length>0&&<button type="button" onClick={()=>run(reopen)}><IconUndo/>Mở lại phiếu vừa đóng</button>}
      <button type="button" onClick={()=>run(()=>commands.execute('workbench:reset-layout'))}><IconFullscreen/>Đặt lại bố cục</button>
      <button type="button" aria-expanded={help} onClick={()=>setHelp(!help)}><IconQuestionCircle/>Phím tắt</button>
      {help&&<dl>{[['Ctrl + K','Tìm lệnh'],['Ctrl + Shift + F','Tìm phiếu'],['Alt + N','Tạo mới'],['Ctrl + S','Lưu bản nháp'],['↓ khi tìm','Đến kết quả'],['↑ / ↓','Di chuyển dòng'],['Space / Shift + Space','Chọn dòng / khoảng'],['Ctrl + A','Chọn cả trang'],['Ctrl + Enter','Sửa các dòng đã chọn'],['Esc','Bỏ chọn dòng hoặc xóa tìm kiếm'],['Enter','Mở phiếu'],['F2','Sửa ô'],['Tab','Lưu và chuyển ô'],['Esc','Hủy sửa ô'],['Shift + F10','Thao tác trên dòng']].map(([key,label])=>
        <div key={key}><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl>}
    </div>
  </>;
}
