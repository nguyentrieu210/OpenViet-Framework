import {useId} from 'react';
import {hatch,marker,spacing} from './symbolGeometry';
export function Hatch({id,glyph,tone='currentColor'}:{id:string;glyph:string;tone?:string}){
  return <defs><pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse">
    <path d={hatch(glyph)} fill="none" stroke={tone} strokeWidth={glyph==='dots'?2.4:1} strokeLinecap="round"/>
  </pattern></defs>;
}
export function SymbolKey({kind,glyph,outline,size}:{kind:string;glyph:string;outline?:string;size?:number}){
  const id=useId(),point=marker(glyph);
  const radius=Math.min(7,Math.max(3,size??6));
  const width=Math.min(4,Math.max(1,(size??2)*.75));
  if(kind.endsWith('Point')&&point)return <path transform={'translate(10 9) scale('+radius/10+')'} stroke={outline??'none'} strokeWidth={10/radius} fill="currentColor" fillRule="evenodd" d={point}/>;
  if(kind.endsWith('LineString'))return <g strokeDasharray={spacing(glyph,width)}>
    {outline&&<path d="M1 14L19 4" stroke={outline} strokeWidth={width+2}/>}
    <path d="M1 14L19 4" stroke="currentColor" strokeWidth={width}/>
  </g>;
  return <>
    {hatch(glyph)&&<Hatch id={id} glyph={glyph}/>}
    {outline&&<rect x="3" y="3" width="14" height="12" fill="none" stroke={outline} strokeWidth={width+2}/>}
    <rect x="3" y="3" width="14" height="12" strokeWidth={width} fill="currentColor" fillOpacity={glyph==='none'?0:.28} stroke="currentColor"/>
    {hatch(glyph)&&<rect x="3" y="3" width="14" height="12" fill={'url(#'+id+')'}/>}
  </>;
}
