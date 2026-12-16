const blue='#4888bc', ink='#355267',leaf='#52a775',sun='#ffd058',red='#d95b41',paper='#fafcfd';
const square=(x:number,y:number)=><rect x={x} y={y} width="4" height="4" fill={paper}/>;
const patch=<path fill="#95c68b" d="M3 6L14 3L21 10L17 20L5 18Z"/>;
function glass(sign:'+'|'-'|'area'|'layer'){
  return <><path strokeWidth="4" stroke={ink} d="M4 20L10 14"/><path d="M4 20L10 14" stroke={sun}/>
    <circle cx="14" cy="9" r="7.7" fill={paper}/>
    {sign==='layer'?<path d="M9 7L16 5L19 10L14 13L10 12Z" fill={leaf}/>:sign==='area'?<path d="M10 5h8v8h-8Z" strokeDasharray="2 2"/>:
      <path d={sign==='+'?'M10 9H18M14 5V13':'M10 9H18'} stroke={blue} strokeWidth="2.5"/>}</>;
}
const page=<path fill={paper} d="M4 2H15L20 7V22H4ZM15 2V8H20"/>;
const vertices=<>{patch}{square(1,4)}{square(12,1)}{square(18,8)}{square(15,18)}{square(3,16)}</>;
const add=<><circle cx="17.5" cy="17.5" r="6" fill={leaf}/><path stroke="white" d="M14 17.5H21M17.5 14V21" strokeWidth="2"/></>;
const glyphs={
  split:<>{patch}<path d="M15 1 8 23" stroke={paper} strokeWidth="4"/><path d="M15 1 8 23" stroke={red} strokeDasharray="3 1"/></>,
  merge:<><path d="M2 6L14 2V8L22 6V19L10 22V16L2 18Z" fill={leaf}/><path d="M6 11H17M9 8L6 11L9 14M14 8L17 11L14 14" stroke={paper}/></>,
  topology:<>{vertices}<path d="M5 17L11 22L22 8" stroke={red} strokeWidth="2.4" fill="none"/></>,
  exportLayer:<><path fill={paper} d="M3 3H16L21 8V21H3Z"/><path fill={leaf} d="M6 9H12V6L19 12L12 18V15H6Z"/></>,
  model:<><path d="M6 11H12V5H17M12 11V19H17"/><rect x="1" y="8" width="7" height="6" rx="1" fill={sun}/><rect x="16" y="2" width="7" height="6" rx="1" fill={blue}/><rect x="16" y="16" width="7" height="6" rx="1" fill={leaf}/></>,
  new:page,
  open:<><path d="M2 20V4H10L12 7H21V20Z" fill="#eaae39"/><path d="M2 20L5 10H23L20 20Z" fill={sun}/></>,
  save:<><path fill={blue} d="M2 2H18L22 6V22H2Z"/><path d="M6 2V10H17V2M5 22V13H19V22Z" fill={paper}/><path d="M14 4V8M8 16H16M8 19H16"/></>,
  options:<>{page}<path d="M7 7H12M7 11H16M7 15H14"/><circle cx="17.5" cy="17" r="5.2" fill={sun}/><path d="M15 17H20M17.5 14.5V19.5"/></>,
  refresh:<><path stroke={blue} strokeWidth="3" d="M4 10A8 8 0 0 1 19 8M20 14A8 8 0 0 1 5 16"/><path fill={blue} stroke={blue} d="M20 2V9H13ZM4 22V15H11Z"/></>,
  pan:<path fill={paper} d="M5 12V6C5 4 8 4 8 6V10V3.5C8 1 11.5 1 11.5 3.5V9V3C11.5 1 15 1 15 3V10V5C15 2.8 18.5 2.8 18.5 5V13L20 11C22 9 24 11 22 14L17 21H8L2 14C0 11 3 10 5 12Z"/>,
  zoomIn:glass('+'),zoomOut:glass('-'),box:glass('area'),layerFit:glass('layer'),
  fit:<><path d="M2 9V2H9L6.5 4.5L12 10L17.5 4.5L15 2H22V9L19.5 6.5L14 12L19.5 17.5L22 15V22H15L17.5 19.5L12 14L6.5 19.5L9 22H2V15L4.5 17.5L10 12L4.5 6.5Z" fill={blue}/></>,
  previous:<path fill={blue} d="M11 4L2 12L11 20V16H16Q19 16 21 20Q22 8 14 8H11Z"/>,
  next:<path fill={blue} d="M13 4L22 12L13 20V16H8Q5 16 3 20Q2 8 10 8H13Z"/>,
  select:<path d="M5 2L20 14H13L17 21L13 23L9 15L4 20Z" fill={sun}/>,
  rect:<><path fill="#ffe79c" strokeDasharray="3 2" d="M2 3H19V17H2Z"/><path fill={paper} d="M13 11L22 18L18 19L16 23Z"/></>,
  poly:<>{patch}<path fill={sun} d="M2 9L10 2L21 8L14 18L5 16Z" strokeDasharray="3 2"/></>,
  identify:<><circle cx="10" cy="10" r="8" fill={blue}/><path d="M9 9H10V14M9 6H10" stroke="white" strokeWidth="2"/><path fill={paper} d="M14 13L22 18L18 19L16 23Z"/></>,
  clear:<><path d="M2 3H17V15H2Z" fill={sun}/><circle cx="16.5" cy="16" r="6.5" fill={red}/><path stroke="white" strokeWidth="2" d="M13 16H20"/></>,
  selectionFit:<><circle cx="12" cy="12" r="7" fill={sun}/><path strokeWidth="2" d="M12 1V7M12 17V23M1 12H7M17 12H23"/></>,
  distance:<path fill={sun} d="M1 9H23V17H1ZM4 9V13M8 9V12M12 9V13M16 9V12M20 9V13"/>,
  area:<>{patch}<path fill={sun} d="M2 22V4L20 22ZM6 18V13L11 18Z" fillRule="evenodd"/></>,
  grid:<path stroke={blue} d="M2 2H22V22H2ZM2 9H22M2 16H22M9 2V22M16 2V22"/>,
  locate:<><circle cx="12" cy="12" r="8" fill={paper}/><path stroke={red} strokeWidth="2" d="M12 1V9M12 15V23M1 12H9M15 12H23"/><circle cx="12" cy="12" r="1.5" fill={red}/></>,
  layer:<><path d="M1 13L12 9L22 13L12 20Z" fill={blue}/><path d="M1 8L12 2L22 8L12 14Z" fill={leaf}/>{add}</>,
  addPoint:<><circle cx="9" cy="9" r="6" fill={sun}/>{add}</>,
  addLine:<><path d="M3 18L9 5L19 8" fill="none" stroke={blue} strokeWidth="2"/>{square(1,16)}{square(7,3)}{square(17,6)}{add}</>,
  draw:<>{vertices}{add}</>,
  edit:<><path d="M2 21L4 15L17 2L22 7L9 20Z" fill={sun}/><path d="M14 5L19 10M4 15L9 20M2 21L3 18L5 20Z"/></>,
  delete:<><path d="M5 7H19L17 22H7Z" fill="#c7d6da"/><path d="M3 6H21M9 3H15" strokeWidth="2"/><path stroke={red} strokeWidth="2" d="M9 11L15 17M15 11L9 17"/></>,
  style:<><path fill={blue} d="M2 2H12V12H2Z"/><circle cx="16" cy="9" r="6" fill={leaf}/><path fill={sun} d="M11 9L18 21H4Z"/></>,
  table:<><path d="M2 3H22V21H2Z" fill={paper}/><path fill={blue} d="M2 3H22V8H2Z"/><path d="M2 12H22M2 16H22M8 8V21M15 8V21"/></>,
  list:<><path fill={paper} d="M2 3H22V21H2Z"/><path d="M5 7H7M5 12H7M5 17H7" stroke={red} strokeWidth="2"/><path d="M10 7H19M10 12H19M10 17H19"/></>,
  database:<><path fill="#80abd3" d="M3 5V19C3 24 21 24 21 19V5"/><ellipse fill="#d6e5f1" cx="12" cy="5" rx="9" ry="3.5"/><path d="M3 10C3 15 21 15 21 10M3 15C3 20 21 20 21 15"/></>,
  processing:<><path fill="#5d93bf" d="M10 1H14L15 5L19 4L22 8L19 11V13L22 16L19 20L15 19L14 23H10L9 19L5 20L2 16L5 13V11L2 8L5 4L9 5Z"/><circle cx="12" cy="12" r="4.5" fill={paper}/></>,
  panel:<><path fill={paper} d="M2 3H22V21H2Z"/><path fill="#93bad7" d="M2 3H9V21H2Z"/><path d="M2 14H9M9 16H22"/></>,
  info:<><path fill={blue} d="M4 2H21V22H4Z"/><path strokeWidth="2.4" stroke="white" d="M9 8C9 3 17 4 16 9C16 11 12 11 12 14M12 17V18"/></>
};
export type Glyph=keyof typeof glyphs;
export function ToolIcon({name}:{name:Glyph}){
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" stroke={ink} strokeWidth="1.25" fill="none" strokeLinejoin="round" strokeLinecap="round">{glyphs[name]}</svg>;
}
