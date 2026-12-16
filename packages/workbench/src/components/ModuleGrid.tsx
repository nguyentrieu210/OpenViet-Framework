import type {ReactNode} from 'react';
import {IconArrowRight} from '@arco-design/web-react/icon';
import {useWorkbench} from '../WorkbenchContext';
import {panelIdForDocType} from '../registries';
import type {RegisteredDocType} from '../types';
import {modulePresentation} from './modulePresentation';
import './app-home.css';

type Tile = {id:string; title:string; icon:ReactNode; tone?:string; summary?:string; detail?:string; label?:string};

export function documentTile(doc:RegisteredDocType, technical=false):Tile {
  const {icon:Icon,tone,summary} = modulePresentation(doc);
  return {
    id:panelIdForDocType(doc.app,doc.name), title:doc.label, icon:<Icon/>, tone, summary,
    detail:technical ? `${doc.name} · v${doc.version} · ${doc.fields.length} trường${doc.is_submittable?' · Có duyệt':''}` : undefined,
  };
}

export function ModuleGrid({items}:{items:Tile[]}) {
  const {commands}=useWorkbench();
  return <div className="app-modules">{items.map(({id,title,icon,tone,summary,detail,label}) =>
    <button key={id} type="button" aria-label={label ?? title} data-tone={tone} onClick={()=>commands.execute(id)}>
      <span className="app-glyph" aria-hidden="true">{icon}</span>
      <IconArrowRight className="app-arrow" aria-hidden="true" />
      <strong>{title}</strong>
      {summary && <small>{summary}</small>}
      {detail && <small className="app-module-meta">{detail}</small>}
    </button>
  )}</div>;
}
