import {useEffect,useState,type ComponentType} from 'react';
import {IconClose,IconCopy,IconLayout} from '@arco-design/web-react/icon';
import type {IDockviewPanelProps} from 'dockview-react';
import {panelKey} from '../registries';

type Tool='layers'|'browser'|'digitizing';

// The title controls operate on the active panel, never the other tabs in its group.
export function dockTool(tool:Tool,Content:ComponentType){
  return function DockTool({api,containerApi:dock}:IDockviewPanelProps){
    const [floating,setFloating]=useState(api.location.type==='floating');
    useEffect(()=>{
      const sync=()=>setFloating(api.location.type==='floating');
      sync();
      const sub=api.onDidLocationChange(sync);
      return ()=>sub.dispose();
    },[api]);
    const title=api.title;
    const action=(floating?'Gắn lại ':'Tách khung ')+title;
    function toggle(){
      const self=dock.getPanel(api.id);
      if(!self)return;
      if(!floating){
        dock.addFloatingGroup(self,{width:Math.max(248,api.width),height:Math.max(190,api.height+24)});
        return;
      }
      const find=(id:string)=>dock.getPanel(panelKey('openviet_gis',id))?.group;
      const peer=['layers','browser'].filter(id=>id!==tool).map(find).find(g=>g?.api.location.type==='grid');
      const lower=find('digitizing');
      const anchor=peer??(tool!=='digitizing'&&lower?.api.location.type==='grid'?lower:find('map'));
      if(!anchor||anchor.api.location.type!=='grid')return;
      const position=peer?(tool==='digitizing'?'bottom':'center'):anchor===lower?'top':'left';
      api.moveTo({group:anchor,position});
      if(position==='left')api.setSize({width:300});
      if(position==='bottom')api.setSize({height:176});
      if(tool!=='digitizing')api.group.api.setHeaderPosition('bottom');
    }
    return <div className="ovg-dock-tool">
      <div className="ovg-dock-title" onDoubleClick={e=>{if(e.target===e.currentTarget)toggle()}}>
        {title}
        <button type="button" title={action} aria-label={action} onClick={toggle}>{floating?<IconLayout/>:<IconCopy/>}</button>
        <button type="button" title={'Đóng '+title} aria-label={'Đóng '+title} onClick={()=>api.close()}><IconClose/></button>
      </div>
      <Content/>
    </div>;
  };
}
