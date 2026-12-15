import {useId} from 'react';
import {hatch,marker,spacing} from './symbolGeometry';
export function Hatch({id,glyph}:{id:string;glyph:string}){
  return <defs><pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse">
    <path d={hatch(glyph)} fill="none" stroke="#253849" strokeWidth={glyph==='dots'?2.4:1} strokeLinecap="round"/>
  </pattern></defs>;
}
export function SymbolKey({kind,glyph}:{kind:string;glyph:string}){
  const id=useId(),point=marker(glyph);
  if(kind.endsWith('Point')&&point)return <path transform="translate(10 9) scale(.65)" fill="currentColor" fillRule="evenodd" d={point}/>;
  if(kind.endsWith('LineString'))return <path d="M1 14L19 4" stroke="currentColor" strokeWidth="1.6" strokeDasharray={spacing(glyph,1.35)}/>;
  return <>
    {hatch(glyph)&&<Hatch id={id} glyph={glyph}/>}
    <rect x="1" y="2" width="18" height="14" fill="currentColor" fillOpacity={glyph==='none'?0:.28} stroke="currentColor"/>
    {hatch(glyph)&&<rect x="1" y="2" width="18" height="14" fill={'url(#'+id+')'}/>}
  </>;
}
