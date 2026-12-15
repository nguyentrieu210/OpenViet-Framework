export type SnapOptions={
  enabled:boolean;
  scope:'all'|'active'|'selected';
  target:'both'|'vertex'|'edge'|'smart'|'intersection'|'midpoint'|'perpendicular';
  draft?:boolean;
  unit:'pixel'|'mercator';
  pixel:number;
  mercator:number;
  selected:string[];
  perLayer:Record<string,Partial<Record<'pixel'|'mercator',number>>>;
};
export function tolerance(unit:SnapOptions['unit'],value:unknown){
  if(typeof value!=='number'||!Number.isFinite(value))return;
  return unit==='pixel'?(Number.isInteger(value)&&value>=4&&value<=25?value:undefined)
    :(value>=.1&&value<=1000?value:undefined);
}
const key=(id:unknown):id is string=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(id)&&
  !['__proto__','constructor','prototype'].includes(id);
export function snapOptions(input?:Partial<SnapOptions>|null):SnapOptions{
  const perLayer:SnapOptions['perLayer']={};
  for(const [id,values] of Object.entries(input?.perLayer??{})){
    if(!key(id))continue;
    const pixel=tolerance('pixel',values?.pixel),mercator=tolerance('mercator',values?.mercator);
    if(pixel||mercator)perLayer[id]={pixel,mercator};
  }
  return {enabled:input?.enabled===true,
    scope:input?.scope==='active'||input?.scope==='selected'?input.scope:'all',
    draft:input?.draft===true,
    target:input?.target&&['vertex','edge','midpoint','intersection','smart','perpendicular'].includes(input.target)?input.target:'both',
    unit:input?.unit==='mercator'?'mercator':'pixel',
    pixel:tolerance('pixel',input?.pixel)??10,mercator:tolerance('mercator',input?.mercator)??10,
    selected:Array.isArray(input?.selected)?[...new Set(input.selected.filter(key))]:[],perLayer};
}
export function layerTolerance(options:SnapOptions,id:string,active?:string){
  if(options.scope==='active'&&active!==id||options.scope==='selected'&&!options.selected.includes(id))return 0;
  const {unit,perLayer}=options;
  return (Object.hasOwn(perLayer,id)?tolerance(unit,perLayer[id][unit]):undefined)??options[unit];
}
