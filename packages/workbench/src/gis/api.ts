import type {TeamAction} from './featureTeam';
import type {PluginAction} from './pluginPlan';
import type {Sheet} from './printPlan';
function readSheet(row:Row):Sheet{
  return {id:uuid(row.id),name:text(row.name),revision:revision(row.revision),document:object(row.document) as Sheet['document']};
}
import type {Model,Step,Link} from './processingModel';
// OpenVietGIS api-rust v1. Cookies remain on the GIS origin. Layer pins describe
// the source snapshot, not a single feature or the order of a map's layers.
export type GisScope = { organizationId: string; projectId: string };
export type ProviderSource=GisScope&{id:string;name:string;layer:string;protocol:string;codes:number[];generation:number};
export type ProviderSample={crs:number;attribution:string;license:string;image?:string;features:GisFeature[]};
export type GisOrganization = { id: string; name: string };
export type GisProject = { id: string; name: string };
export type GisField = { id: string; name: string; type: string; nullable: boolean };
export type GisManualLayer = {
  name: string;
  geometryType: 'Point' | 'LineString' | 'Polygon';
  fields: GisField[];
};
export type GisLayer = GisScope & {
  revision?:number;
  id: string; name: string; sourceId: string; contentRevision: string; schemaRevision: string;
  readable: boolean; canExport?:boolean; windowSource?:boolean; processable:boolean; editable: boolean; canCreate: boolean; canDelete: boolean;
  canGeometry: boolean; canAttributes: boolean; canNative?: boolean; geometryType: string; nativeCrs: number;
  fields: GisField[]; featureCount: number | null;
  // Catalog lifecycle and render capability for read-only references (SPEC 033); absent on local layers.
  renderable?: boolean; state?: 'active'|'retired'|'not_ready';
};
export type AttributeCondition={field:string;op:string;value:boolean|string|number};
// Typed filter AST of 0c49d376 queries/domain.rs. The server binds every value.
export type AttributeFilter=AttributeCondition|{op:'not';condition:AttributeFilter}|{op:'and'|'or';conditions:AttributeFilter[]};
export type AttributeOptions={
  sort?:string;descending?:boolean;offset?:number;fingerprint?:string;
  filter?:AttributeFilter;
  spatial?:{predicate:string;reference_layer_id?:string;crs_code?:number;geometry?:GisGeometry};
  reference?:GisLayer;
};
export type GisGeometry = { type: string; coordinates: unknown };
export type GisFeature = {
  type: 'Feature'; id: string; geometry: GisGeometry | null;
  properties: Record<string, unknown>; version?: number;
};
export type WindowBounds=[number,number,number,number];
export type WindowFeature={id:string;geometry:GisGeometry};
export type GisFeaturePage = { features: GisFeature[]; next: string | null };

export class GisError extends Error {
  readonly status: number;
  readonly code: string;
  /** The refusal body as sent (`{code, message, details}`), e.g. a data-rules violation list. */
  readonly body: unknown;
  constructor(status: number, message: string, code = '', body: unknown = null) {
    super(message);
    this.name = 'GisError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

type Row = Record<string, unknown>;
function check(ok: unknown): asserts ok {
  if (!ok) throw new GisError(502, 'Dữ liệu GIS trả về không khớp với yêu cầu.');
}
function object(value: unknown): Row {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Row;
}
function items(value: unknown): Row[] {
  check(Array.isArray(value));
  return value.map(object);
}
function text(value: unknown): string {
  check(typeof value === 'string' && value.length > 0);
  return value;
}
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
// Nested WGS 84 positions, as GeoJSON coordinates.
function lonLat(c:unknown):boolean{
  return Array.isArray(c)&&c.length>0&&(typeof c[0]==='number'?c.length===2&&finite(c[0])&&finite(c[1])&&
    Math.abs(c[0])<=180&&Math.abs(c[1])<=90:c.every(lonLat));
}
export type RasterReportMethod='profile'|'streams'|'polygonize';
export type ReportCollection={type:'FeatureCollection';features:{type:'Feature';geometry:GisGeometry;properties:Row}[]};
export type RasterReport={method:'profile';samples:{distance:number;lon:number;lat:number;elevation:number|null}[]}|
  {method:'streams'|'polygonize';geojson:ReportCollection};
function uuid(value: unknown): string {
  check(typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value));
  return value;
}
function pin(value: unknown): string {
  check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value));
  return value;
}
function featureId(value: unknown): string {
  check(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value));
  return value;
}
function scoped(row: Row, scope: GisScope) {
  check(row.organization_id === scope.organizationId && row.project_id === scope.projectId);
}
function projectPath(scope: GisScope) {
  return '/organizations/' + uuid(scope.organizationId) + '/projects/' + uuid(scope.projectId);
}
// The service token goes in the Authorization header, never in these URLs.
export function ogcUrls(scope:GisScope,origin:string){
  const base=new URL(origin).origin+'/api/v1'+projectPath(scope)+'/ogc';
  return {features:base+'/features',wfs:base+'/wfs',wms:base+'/wms'};
}
function requireScope(scope: GisScope, layer: GisLayer) {
  if (layer.organizationId !== scope.organizationId || layer.projectId !== scope.projectId)
    throw new GisError(409, 'Lớp dữ liệu thuộc dự án khác. Hãy tải lại bản đồ.');
}

function checkedRead(data:unknown,scope:GisScope,layer:GisLayer,crs=4326){
  const page=object(data),context=object(page.context);
  scoped(context,scope);
  check(context.layer_id===layer.id&&context.source_id===layer.sourceId
    &&context.content_revision===layer.contentRevision&&context.schema_revision===layer.schemaRevision
    &&context.geometry_included===true&&object(context.response_crs).code===crs);
  return page;
}
function readQuery(scope:GisScope,layer:GisLayer){
  requireScope(scope,layer);
  if(!layer.readable)throw new GisError(403,'Không được đọc lớp này.');
  const pins=new URLSearchParams({content_revision:pin(layer.contentRevision),schema_revision:pin(layer.schemaRevision)});
  return {base:projectPath(scope)+'/layers/'+uuid(layer.id),pins};
}
function bounds(value:unknown,allowPoint:boolean):WindowBounds{
  check(Array.isArray(value)&&value.length===4&&value.every(Number.isFinite));
  const [w,s,e,n]=value;
  check(w>=-180&&e<=180&&s>=-85.0511287798066&&n<=85.0511287798066);
  check(allowPoint?w<=e&&s<=n:w<e&&s<n);
  return [w,s,e,n];
}

// SPEC 086 SC-008: the server requires this acknowledgement on extended VN-2000 zones and refuses it on every other CRS.
export const extendedVn2000=(code:number)=>code===3405||code===3406||code>=5896&&code<=5898||code>=9205&&code<=9218;
// SPEC 086 FR-010: VN-2000 layers are edited in their stored coordinates only.
export const nativeVn2000=(code:number)=>code===4756||code===5899||extendedVn2000(code);
// One "x y" vertex per line, polygon rings split by a blank line. Numbers pass through unchanged.
export function typedCoordinates(type:string,input:string){
  const rings=input.trim().split(/\n\s*\n/).map(ring=>ring.trim().split('\n').map(line=>{
    const v=line.trim().split(/\s+/);
    if(v.length!==2||!v.every(n=>/^[-+]?\d+(\.\d+)?$/.test(n)))
      throw new GisError(422,'Mỗi dòng cần đúng hai số, dấu chấm thập phân. Ví dụ: 601234.56 1234567.89');
    return v.map(Number);
  }));
  const closed=(r:number[][])=>r.length>=4&&r[0][0]===r.at(-1)![0]&&r[0][1]===r.at(-1)![1];
  if(type==='Point'&&rings.length===1&&rings[0].length===1)return rings[0][0];
  if(type==='LineString'&&rings.length===1&&rings[0].length>=2)return rings[0];
  if(type==='Polygon'&&rings.every(closed))return rings;
  throw new GisError(422,'Số đỉnh không hợp với '+type+'. Mỗi vòng đa giác cần ít nhất 4 đỉnh, đỉnh cuối trùng đỉnh đầu.');
}
export function coordinateText(type:string,coordinates:unknown){
  const line=(v:unknown)=>(v as number[]).join(' '),c=coordinates as unknown[];
  return type==='Point'?line(c):type==='LineString'?c.map(line).join('\n'):type==='Polygon'?(c as unknown[][]).map(r=>r.map(line).join('\n')).join('\n\n'):'';
}
const nativeAck=(layer:GisLayer)=>extendedVn2000(layer.nativeCrs)?{acknowledge_native_crs:layer.nativeCrs}:{};
function parseLayer(row: Row, scope: GisScope, projectEdit: boolean): GisLayer {
  const source = object(row.source);
  const schema = object(source.schema);
  scoped(row, scope);
  scoped(source, scope);
  check(row.source_id === source.id && source.schema_revision === schema.schema_revision);
  const caps = items(row.capabilities);
  const can = (key: string) => caps.some(c => c.name === key && c.available === true && c.actor_authorized === true && c.technical_supported !== false);
  const actions = row.access_actions;
  const allowed = (name: string) => projectEdit && (actions === undefined || (Array.isArray(actions) && actions.includes(name)));
  const nativeCrs = source.stored_crs == null ? 0 : Number(object(source.stored_crs).code);
  const readable = can('feature_read') && nativeCrs > 0;
  // Geometry on the canvas is a WGS84 copy, never a native projected edit.
  const edit = readable && can('edit') && source.kind !== 'reference_fixture';
  const canCreate = edit && nativeCrs === 4326 && allowed('create');
  const canGeometry = edit && nativeCrs === 4326 && allowed('geometry');
  const canDelete = edit && allowed('delete');
  const canAttributes = edit && allowed('attributes');
  const canNative = edit && nativeVn2000(nativeCrs) && allowed('geometry');
  return {
    ...scope, id: uuid(row.id), sourceId: uuid(source.id), name: text(row.name),
    revision:row.layer_revision==null?undefined:revision(row.layer_revision),
    geometryType: text(schema.geometry_family), nativeCrs,
    // ovg-storage viewport::render_snapshot accepts fewer sources than the feature catalog.
    windowSource:schema.dimensions==='XY'&&['reference_fixture','imported_file','derived_processing'].includes(String(source.kind))
      &&['Point','LineString','Polygon'].includes(String(schema.geometry_family)),
    contentRevision: pin(source.content_revision), schemaRevision: pin(source.schema_revision),
    featureCount: typeof source.feature_count === 'number' ? source.feature_count : null,
    canExport:readable&&can('export')&&(actions===undefined||Array.isArray(actions)&&actions.includes('export')),
    readable, processable:readable&&row.lifecycle==='active'&&source.lifecycle==='active'&&source.validation_state==='ready', editable: canCreate || canGeometry || canDelete || canAttributes,
    canAttributes, canCreate, canDelete, canGeometry, canNative, renderable: can('render'),
    state: row.lifecycle !== 'active' || source.lifecycle !== 'active' ? 'retired' : source.validation_state === 'ready' ? 'active' : 'not_ready',
    fields: items(schema.fields).map(f => ({
      id: text(f.field_id), name: text(f.name), type: text(f.type), nullable: f.nullable === true,
    })),
  };
}

function parseFeature(row: Row): GisFeature {
  const shape = row.geometry == null ? null : object(row.geometry);
  if (shape) check(Array.isArray(shape.coordinates));
  return {
    type: 'Feature', id: featureId(row.feature_id), properties: object(row.attributes),
    geometry: shape && { type: text(shape.type), coordinates: shape.coordinates },
  };
}

const messages: Record<number, string> = {
  401: 'Vui lòng đăng nhập lại bằng OpenViet ID.',
  403: 'Bạn không có quyền thao tác hoặc phiên GIS đã hết hạn.',
  404: 'Không tìm thấy dữ liệu trong phạm vi dự án.',
  409: 'Dữ liệu GIS đã thay đổi. Hãy tải lại và đối chiếu trước khi lưu.',
  422: 'Dữ liệu không hợp lệ. Hãy kiểm tra thuộc tính, hình học và hệ tọa độ.',
  429: 'Quá nhiều yêu cầu GIS. Vui lòng thử lại sau.',
};

// Project display state has its own revision, independent of feature changesets.
export type ProjectViewpoint = {
  longitude:number; latitude:number; zoom:number; bearing:number; pitch:number; crs:4326;
};
export type ProjectReference = {
  layer_id:string; visible:boolean; group?:string; display?:Row;
  style:{color:string;opacity:number;width:number;radius:number};
};
export type ProjectConfig = {layers:ProjectReference[];basemap:'grid';default_viewpoint:ProjectViewpoint|null};
export type ProjectMap = GisScope & {id:string;revision:number;config:ProjectConfig};
export type ProjectRevision = {revision:number;actor:string;when:string;config:ProjectConfig};
export type ViewIntent = {mode:'preserve'|'clear'}|{mode:'set';value:ProjectViewpoint};
export type MapChange = {base:ProjectMap;operation:string;layers:ProjectReference[];view:ViewIntent};

function inRange(n:unknown,min:number,max:number): asserts n is number {
  check(typeof n==='number' && Number.isFinite(n) && n>=min && n<=max);
}
function revision(value:unknown) {
  check(typeof value==='number' && Number.isSafeInteger(value) && value>=0);
  return value;
}
function viewpoint(value:unknown):ProjectViewpoint {
  const {longitude,latitude,zoom,bearing,pitch,crs}=object(value);
  inRange(longitude,-180,180);inRange(latitude,-85.05112878,85.05112878);inRange(zoom,0,22);
  inRange(bearing,-180,180);inRange(pitch,0,60);check(crs===4326);
  return {longitude,latitude,zoom,bearing,pitch,crs};
}
function references(value:unknown):ProjectReference[] {
  const rows=items(value);
  const seen=new Set<string>();
  check(rows.length<=32);
  return rows.map(row=>{
    const layer_id=uuid(row.layer_id), {visible,group,display}=row;
    check(!seen.has(layer_id) && typeof visible==='boolean');
    seen.add(layer_id);
    const {color,opacity,width,radius}=object(row.style);
    check(typeof color==='string' && /^#[\da-f]{6}$/i.test(color));
    inRange(opacity,0,1);inRange(width,1,12);inRange(radius,2,20);
    const result:ProjectReference={layer_id,visible,style:{color,opacity,width,radius}};
    if(group!==undefined){
      check(typeof group==='string' && group.length>0 && Array.from(group).length<=200 && group.split('/').length<=4);
      result.group=group;
    }
    // Preserve opaque display rules as data. Do not spread them into the renderer.
    if(display!==undefined)result.display=object(display);
    return result;
  });
}
export function configuration(value:unknown):ProjectConfig {
  const {layers,basemap,default_viewpoint}=object(value);
  check(basemap==='grid');
  return {layers:references(layers),basemap,default_viewpoint:default_viewpoint===null?null:viewpoint(default_viewpoint)};
}
function receipt(value:unknown,change:MapChange) {
  const result=object(value);
  check(result.map_id===uuid(change.base.id) && result.operation_id===uuid(change.operation)
    && revision(result.configuration_revision)===change.base.revision+1);
  return result.configuration_revision as number;
}

export type Parameter={key:string;type:'integer'|'number'|'string';min?:number;max?:number;choices?:Array<string|number>;initial?:string;nullable:boolean};
export type Algorithm={id:string;name:string;provider:string;pair:boolean;params:Parameter[]};
export type ProcessPlan={algorithm:Algorithm;input:GisLayer;overlay?:GisLayer;parameters:Row;name:string;operation:string};
const states=['queued','running','cancelled','succeeded','failed'] as const;
export type Job={id:string;op:string;algorithm:string;name:string;status:typeof states[number];count:number|null;
  output?:string;source?:string;version?:string;error?:string;at:string};

const modelRecord=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function modelLink(v:unknown):Link{
  if(!modelRecord(v)||typeof v.id!=='string'||!uuid(v.id)||v.type!=='layer'&&v.type!=='step')throw Error('Liên kết bước không hợp lệ.');
  return {type:v.type,id:v.id};
}
export function readModel(v:unknown):Model{
  if(!modelRecord(v)||typeof v.id!=='string'||!uuid(v.id)||typeof v.name!=='string'||!v.name.trim()||typeof v.revision!=='number'||
    !Number.isSafeInteger(v.revision)||v.revision<1||!modelRecord(v.graph)||v.graph.version!==1||
    !Array.isArray(v.graph.nodes)||!v.graph.nodes.length||v.graph.nodes.length>12)throw Error('Không đọc được phiên bản mô hình.');
  const nodes=v.graph.nodes.map((s:unknown):Step=>{
    if(!modelRecord(s)||typeof s.id!=='string'||!uuid(s.id)||typeof s.name!=='string'||typeof s.algorithm!=='string'||!modelRecord(s.parameters)||
      s.c!=null||typeof s.x!=='number'||typeof s.y!=='number'||
      Object.values(s.parameters).some(x=>x!==null&&typeof x!=='string'&&!Number.isFinite(x)))throw Error('Bước không thuộc mô hình vector.');
    return {id:s.id,algorithm:s.algorithm,name:s.name,a:modelLink(s.a),b:s.b==null?undefined:modelLink(s.b),
      parameters:Object.fromEntries(Object.entries(s.parameters).sort(([a],[b])=>a.localeCompare(b,'en'))),x:s.x,y:s.y};
  });
  return {id:v.id,name:v.name,revision:v.revision,graph:{version:1,nodes}};
}

function algorithm(row:Row):Algorithm{
  const id=text(row.id);
  check(/^[a-z][a-z0-9_]{0,63}$/.test(id)&&row.provider_id==='openvietgis'&&row.category==='vector');
  check(Array.isArray(row.capabilities)&&row.capabilities.includes('vector.read'));
  const keys=row.required_inputs;
  check(Array.isArray(keys)&&keys[0]==='input_layer_id'&&(keys.length===1||(keys.length===2&&keys[1]==='overlay_layer_id')));
  const params=Object.entries(object(row.parameters_schema)).map(([key,raw]):Parameter=>{
    const {type,min,max,enum:choices,default:initial,nullable}=object(raw);
    check(/^[a-z][a-z0-9_]{0,63}$/.test(key)&&!Object.hasOwn(Object.prototype,key));
    check(type==='integer'||type==='number'||type==='string');
    check(choices===undefined||Array.isArray(choices)&&choices.length>0&&choices.every(c=>typeof c==='string'||Number.isFinite(c)));
    check((min===undefined||typeof min==='number')&&(max===undefined||typeof max==='number'));
    return {key,type,min,max,choices,initial:initial===undefined?undefined:String(initial),nullable:nullable===true};
  });
  return {id,name:text(row.name),provider:text(row.provider_name),pair:keys.length===2,params};
}

function sourcePin(scope:GisScope,layer:GisLayer){
  requireScope(scope,layer);
  check(layer.readable&&layer.processable&&layer.featureCount!==null);
  return {source_id:uuid(layer.sourceId),content_revision:pin(layer.contentRevision),schema_revision:pin(layer.schemaRevision)};
}
function checkedJob(scope:GisScope,raw:unknown,plan?:ProcessPlan):Job{
  const row=object(raw);
  scoped(row,scope);
  const status=text(row.status) as Job['status'];
  check(states.includes(status));
  const at=text(row.created_at);
  check(Number.isFinite(Date.parse(at)));
  const job:Job={id:uuid(row.id),op:text(row.operation_id),algorithm:text(row.algorithm_id),name:text(row.output_name),status,
    at,count:null,error:row.error_code?text(row.error_code):undefined};
  if(status==='succeeded'){
    job.count=revision(row.feature_count);
    job.output=uuid(row.output_layer_id);job.source=uuid(row.output_source_id);job.version=pin(row.output_content_revision);
  }
  if(plan){
    check(job.algorithm===plan.algorithm.id&&job.op===plan.operation&&job.name===plan.name.trim());
    const refs=object(row.input_refs);
    for(const [prefix,layer] of [['input',plan.input],['overlay',plan.overlay]] as const){
      if(!layer){check(refs.overlay_layer_id==null);continue}
      check(refs[prefix+'_layer_id']===layer.id);
      for(const [k,v] of Object.entries(sourcePin(scope,layer)))check(refs[prefix+'_'+k]===v);
    }
    if(plan.algorithm.id==='reproject')check(row.output_crs===plan.parameters.target_srid);
  }
  return job;
}

export type ShapeOperation={kind:'create';id:string;geometry:GisGeometry;properties:Row}|
  {kind:'update';id:string;geometry:GisGeometry}|{kind:'delete';id:string};
function matchesShapes(row:LayerChange,ops:ShapeOperation[]){
  const expected=new Map(ops.map(o=>[o.id,o.kind]));
  return row.operations.length===ops.length&&row.operations.every(op=>expected.get(op.feature)===op.kind&&expected.delete(op.feature));
}
export type ChangeOperation={
  feature:string;kind:'create'|'update'|'delete';before:Row|null;after:Row|null;
  beforeGeometry:Row|null;afterGeometry:Row|null;
};
export type LayerChange=GisScope&{
  sourceId:string;id:string;operation:string;actor:string;when:string;summary:string;
  count:number;base:string;result:string;reverts:string|null;operations:ChangeOperation[];
};
// E03 revert in 277af6fb reconstructs geometry from rounded GeoJSON. A
// table restore is an ordinary attribute commit, never a native reversal.
const tableEdit='Sửa bảng thuộc tính';
const tableRestore=/^(UNDO_TABLE|REDO_TABLE) · [a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function isTableChange(row:LayerChange){
  return !row.reverts&&(row.summary===tableEdit||row.summary==='Sửa thuộc tính'||
    row.summary.startsWith('Tính trường ')||tableRestore.test(row.summary));
}
export function reversalMode(entry:LayerChange){
  if(isTableChange(entry))return entry.summary.startsWith('UNDO_TABLE · ')?'REDO':'UNDO';
  return entry.reverts && entry.summary!=='REDO · '+entry.reverts ? 'REDO' : 'UNDO';
}
function checkedChange(layer:GisLayer,row:Row,detail=false):LayerChange{
  scoped(row,layer);
  check(row.source_id===layer.sourceId);
  const reverts=row.reverted_from_changeset_id===null?null:uuid(row.reverted_from_changeset_id);
  check(row.status===(reverts?'reverted':'committed'));
  const count=Number(row.operation_count);
  check(count===row.operation_count&&Number.isSafeInteger(count)&&count>0);
  const when=text(row.created_at);
  check(Number.isFinite(Date.parse(when))&&typeof row.summary==='string');
  const nullable=(v:unknown)=>v===null?null:object(v);
  const operations=items(row.operations).map((op,index):ChangeOperation=>{
    const kind=op.op_type;
    check(op.ordinal===index&&(kind==='create'||kind==='delete'||kind==='update'));
    return {kind,feature:featureId(op.feature_id),before:nullable(op.before_properties),
      after:nullable(op.after_properties),beforeGeometry:nullable(op.before_geometry),afterGeometry:nullable(op.after_geometry)};
  });
  check(operations.length===(detail?count:0));
  return {organizationId:layer.organizationId,projectId:layer.projectId,sourceId:layer.sourceId,
    id:uuid(row.id),operation:text(row.operation_id),actor:text(row.actor_display_snapshot),when,
    summary:row.summary,count,base:pin(row.base_content_revision),result:pin(row.resulting_content_revision),reverts,operations};
}
export function isReversal(row:LayerChange,prior:LayerChange,operation:string){
  return row.organizationId===prior.organizationId&&row.projectId===prior.projectId&&row.sourceId===prior.sourceId
    &&row.id!==prior.id&&row.operation===operation&&row.base===prior.result&&row.count===prior.count
    &&(isTableChange(prior)
      ? !row.reverts&&row.summary===reversalMode(prior)+'_TABLE · '+prior.id
      : row.reverts===prior.id&&row.summary===reversalMode(prior)+' · '+prior.id);
}
function requireChange(layer:GisLayer,row?:LayerChange){
  if(!layer.readable)throw new GisError(403,'Không thể đọc lịch sử lớp này.');
  if(row){
    requireScope(row,layer);
    check(row.sourceId===layer.sourceId);
  }
}

/** SPEC 092 project data rules: one versioned document; the server validates its content. */
export type DataRules={revision:number;document:Row};
export type RuleViolation={featureId:string;rule:string;field?:string;message:string};
export type RuleViolations={scanned:number;truncated:boolean;items:RuleViolation[]};
export type CalculationInput={
  field:string; expression:string; ids:string[]|null; operation:string;
};
export type FieldPreview={
  scanned:number;changed:number;failed:number;
  samples:{id:string;before:unknown;after:unknown}[];
  errors:{id:string;message:string}[];
};
function parseCalculation(value:unknown,layer:GisLayer,input:CalculationInput,preview:boolean):FieldPreview{
  const row=object(value);
  check(row.source_id===layer.sourceId&&row.field===input.field);
  function count(n:unknown){
    check(typeof n==='number'&&Number.isInteger(n)&&n>=0&&n<=20000);
    return n;
  }
  const scanned=count(row.scanned),changed=count(row.changed),failed=count(row.failed);
  const wanted=input.ids&&new Set(input.ids);
  check(changed+failed<=scanned&&(!wanted||scanned===wanted.size));
  const seen=new Set<string>();
  function identify(value:unknown){
    const id=featureId(value);
    check(!seen.has(id)&&(!wanted||wanted.has(id)));
    seen.add(id);return id;
  }
  const samples=items(row.preview).map(p=>{
    check(Object.hasOwn(p,'old')&&Object.hasOwn(p,'new'));
    return {id:identify(p.feature_id),before:p.old,after:p.new};
  });
  const errors=items(row.errors).map(e=>({id:identify(e.feature_id),message:text(e.message)}));
  check(errors.length===Math.min(50,failed)&&samples.length===Math.min(50,changed));
  if(preview)check(row.changesets===undefined&&row.content_revision===undefined);
  else{
    check(!failed&&Array.isArray(row.changesets)&&row.changesets.length===Math.ceil(changed/2000));
    check(new Set(row.changesets.map(uuid)).size===row.changesets.length);
    check((pin(row.content_revision)!==layer.contentRevision)===(changed>0));
  }
  return {scanned,changed,failed,samples,errors};
}

export class GisClient {
  private readonly send: typeof fetch;
  constructor(send: typeof fetch = globalThis.fetch.bind(globalThis)) {
    this.send = send;
  }
  private async request(path: string, signal?: AbortSignal, body?: Row, write:'POST'|'PUT'|'PATCH'='POST'): Promise<unknown> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const method = body ? write : 'GET';
    const payload = body && JSON.stringify(body);
    if (body) {
      const csrf = object(await this.request('/auth/csrf', signal));
      headers['X-OpenVietGIS-CSRF'] = text(csrf.token);
      headers['Content-Type'] = 'application/json';
    }
    let res: Response;
    try {
      res = await this.send('/api/v1' + path, {
        signal, method, headers, body: payload, credentials: 'same-origin',
        mode: 'same-origin', redirect: 'error', cache: 'no-store',
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new GisError(0, body
        ? 'Chưa xác nhận được thao tác. Hãy tải lại dữ liệu để kiểm tra.'
        : 'Không kết nối được tới dịch vụ GIS.');
    }
    if (res.status === 204) return null;
    const value: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const code = (value as {code?: unknown} | null)?.code;
      const message = code === 'NO_MATERIAL_CHANGE' ? 'Không có thay đổi để lưu.'
        : code === 'FEATURE_LOCKED' ? 'Đối tượng đang được người khác hoặc phiên khác sửa. Bản nháp vẫn được giữ.'
        : messages[res.status] ?? 'Dịch vụ GIS chưa xử lý được yêu cầu.';
      throw new GisError(res.status, message, typeof code === 'string' ? code : '', value);
    }
    check(value != null);
    return value;
  }
  loginUrl(returnTo = '/', provider = 'rauthy') {
    const safe = /^\/(?!\/)/.test(returnTo) && !/[\\\u0000-\u001f\u007f]|:\/\//.test(returnTo);
    return '/api/v1/auth/login/' + encodeURIComponent(provider) + '?return_to=' + encodeURIComponent(safe ? returnTo : '/');
  }
  /** Sign-in providers the server has configured, with their limits (public auth/providers). */
  async signInProviders(signal?: AbortSignal) {
    return items(await this.request('/auth/providers', signal)).map(p => ({
      id: text(p.id), name: text(p.display_name), existingOnly: p.existing_accounts_only === true,
    }));
  }
  async logout(signal?: AbortSignal): Promise<void> {
    await this.request('/auth/logout', signal, {});
  }
  /** Revokes every browser and native session of this account (auth/logout-all). */
  async logoutAll(signal?: AbortSignal): Promise<void> {
    await this.request('/auth/logout-all', signal, {});
  }
  async deltaIdentity(signal:AbortSignal){return (await this.session(signal)).id}
  async session(signal?: AbortSignal) {
    const result = object(await this.request('/me', signal));
    const user = object(result.user ?? result);
    return { id: uuid(user.id), name: text(user.display_name) };
  }
  async organizations(signal?: AbortSignal): Promise<GisOrganization[]> {
    return items(await this.request('/me/organizations', signal))
      .filter(o => o.status === 'active')
      .map(o => ({ id: uuid(o.id), name: text(o.name) }));
  }
  async projects(organizationId: string, signal?: AbortSignal): Promise<GisProject[]> {
    return items(await this.request('/organizations/' + uuid(organizationId) + '/projects', signal))
      .filter(p => p.status === 'active')
      .map(p => {
        check(p.organization_id === organizationId);
        return { id: uuid(p.id), name: text(p.name) };
      });
  }
  async createProject(organizationId: string, name: string, slug: string, signal?: AbortSignal): Promise<GisProject> {
    const project = object(await this.request('/organizations/' + uuid(organizationId) + '/projects', signal, {
      name: name.trim(), slug: slug.trim(),
    }));
    check(project.organization_id === organizationId && project.status === 'active');
    return { id: uuid(project.id), name: text(project.name) };
  }
  async createLayer(scope: GisScope, input: GisManualLayer, operationId: string, signal?: AbortSignal) {
    const result = object(await this.request(projectPath(scope) + '/layers/manual', signal, {
      operation_id: uuid(operationId), name: input.name.trim(), geometry_family: input.geometryType,
      fields: input.fields.map(f => ({ field_id: f.id, name: f.name.trim(), type: f.type, nullable: f.nullable })),
    }));
    check(result.operation_id === operationId);
    return { layerId: uuid(result.layer_id), sourceId: uuid(result.source_id) };
  }
  async sheets(scope:GisScope,signal:AbortSignal){
    const response=object(await this.request(projectPath(scope)+'/cartography/designer',signal));
    return items(response.items).map(readSheet);
  }
  async saveSheet(scope:GisScope,page:Sheet,signal:AbortSignal){
    const {name,document,id}=page;
    const saved=readSheet(object(await this.request(projectPath(scope)+'/cartography/designer'+(id?'/'+uuid(id):''),signal,
      {name:name.trim(),document,...(id?{revision:revision(page.revision)}:{})},id?'PUT':'POST')));
    check(!id||saved.id===id&&saved.revision===page.revision+1);
    return saved;
  }
  async standardPrint(scope:GisScope,page:Sheet,layers:GisLayer[],format:'pdf'|'png',signal:AbortSignal){
    check(layers.length>0&&layers.length<=20);
    const base=projectPath(scope)+'/cartography/';
    const {paper,landscape,dpi}=page.document;
    const input={name:page.name.trim(),title:page.name.trim(),paper_size:paper,orientation:landscape?'landscape':'portrait',
      crs_code:3857,layer_ids:layers.map(l=>{requireScope(scope,l);check(l.canExport);return uuid(l.id)})};
    const layout=uuid(object(await this.request(base+'layouts',signal,input)).id);
    const path=base+'layouts/'+layout+'/exports';
    const body={output_format:format,dpi};
    const preview=object(await this.request(path+'/preview',signal,body));
    const fingerprint=pin(preview.revision_fingerprint);
    const meta=object(await this.request(path,signal,{...body,expected_revision_fingerprint:fingerprint}));
    const digest=pin(meta.sha256);
    check(meta.layout_id===layout&&meta.output_format===format&&meta.dpi===dpi);
    const mime=format==='pdf'?'application/pdf':'image/png';
    const res=await this.send('/api/v1'+base+'exports/'+uuid(meta.id)+'/download',{
      method:'GET',headers:{Accept:mime},cache:'no-store',credentials:'same-origin',signal,mode:'same-origin',redirect:'error'});
    if(!res.ok)throw new GisError(res.status,'Không thể nhận bản in.');
    check(res.headers.get('content-type')===mime&&res.headers.get('x-content-sha256')===digest);
    const bytes=await res.arrayBuffer();
    check(bytes.byteLength===meta.byte_size&&bytes.byteLength<=64*1024*1024);
    const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    check(actual===digest);
    return {file:new Blob([bytes],{type:mime}),scale:revision(meta.scale_denominator),note:text(meta.scale_accuracy_note),digest};
  }
  async cogo(scope:GisScope,operation:import('./cogo').Operation,input:Row,signal:AbortSignal){
    check(['traverse','intersection','offset','snap'].includes(operation));
    return this.request(projectPath(scope)+'/cad/precision/'+operation,signal,input);
  }
  async drawings(scope:GisScope,signal:AbortSignal,id?:string){
    const path=projectPath(scope)+'/cad/documents'+(id?'/'+uuid(id)+'/versions':'');
    const result=object(await this.request(path,signal));
    return items(result.items).map(record=>{
      const value=object(record);
      check(!id||id===value.id);
      check(Number.isSafeInteger(value.version)&&Number(value.version)>0&&Number(value.version)<=2147483647);
      return {id:uuid(value.id),version:Number(value.version),name:text(value.filename),format:text(value.format),hash:pin(value.sha256)};
    });
  }
  async cadReference(scope:GisScope,id:string,v:number,signal:AbortSignal,georef?:Row){
    check(Number.isSafeInteger(v)&&v>0&&v<=2147483647);
    return this.request(projectPath(scope)+'/cad/documents/'+uuid(id)+'/versions/'+v+'/reference',signal,georef?{georef}:{});
  }
  // Read-only CAD handle ↔ GIS feature links of one stored version (OpenVietGis cad_feature_links).
  async cadLinks(scope:GisScope,id:string,v:number,handle:string,signal:AbortSignal){
    check(Number.isSafeInteger(v)&&v>0&&v<=2147483647&&/^[0-9A-F]{1,32}$/i.test(handle));
    const rows=items(object(await this.request(projectPath(scope)+'/cad/documents/'+uuid(id)+'/versions/'+v+'/links?handle='+handle,signal)).items);
    check(rows.length<=100);
    return rows.map(row=>{
      check(row.document_id===id&&row.version===v&&String(row.handle).toUpperCase()===handle.toUpperCase());
      return {layerId:uuid(row.layer_id),layer:text(row.layer_name),featureId:featureId(row.feature_id),current:row.original_revision===true};
    });
  }
  async lookup(scope:GisScope,query:string,kind:'all'|'feature'|'layer',signal:AbortSignal){
    const q=query.trim();
    if(Array.from(q).length<2||Array.from(q).length>120||q.split(/\s+/).length>8||
      /[\x00-\x1f\x7f]/.test(q)||!/[\p{L}\p{N}]/u.test(q))throw new GisError(400,'Nhập 2–120 ký tự, tối đa 8 từ.');
    const args=new URLSearchParams({q,kind}).toString().replaceAll('.','%2E');
    const [user,page,current]=await Promise.all([this.session(signal),
      this.request(projectPath(scope)+'/navigation/locator?'+args,signal).then(object),this.catalog(scope,signal)]);
    scoped(page,scope);
    check(page.account_id===user.id&&typeof page.truncated==='boolean');
    const seen=new Set<string>();
    const hits=items(page.items).map(row=>{
      const meta=current.layers.find(l=>l.id===row.layer_id);
      if(!meta?.readable||!meta.processable||meta.name!==row.layer_name||meta.revision!==row.layer_revision||
        meta.sourceId!==row.source_id||meta.contentRevision!==row.content_revision||meta.schemaRevision!==row.schema_revision)
        throw new GisError(409,'Lớp đã thay đổi hoặc quyền đọc đã hết. Hãy tìm lại.');
      check((row.kind==='layer'||row.kind==='feature')&&(kind==='all'||row.kind===kind));
      const id=row.kind==='feature'?featureId(row.feature_id):null;
      const key=meta.id+':'+(id??'');
      check(!seen.has(key));seen.add(key);
      return {meta,id,key,label:text(row.label)};
    });
    check(hits.filter(h=>h.id).length<=30&&hits.filter(h=>!h.id).length<=30);
    return {hits,truncated:page.truncated};
  }
  async uploadSource(scope:GisScope,file:File,signal:AbortSignal){
    if(!file.size||file.size>8*1024*1024-8192||!(/\.(?:geojson|json|gpkg|zip|kml|kmz|csv|fgb|parquet)$/i.test(file.name)))
      throw new GisError(422,'Chọn GeoJSON, GeoPackage, Shapefile ZIP, KML, KMZ, CSV, FlatGeobuf hoặc GeoParquet dưới 8 MiB.');
    const csrf=object(await this.request('/auth/csrf',signal));
    const form=new FormData();form.set('file',file);
    const res=await this.send('/api/v1'+projectPath(scope)+'/imports/upload',{
      headers:{Accept:'application/json','X-OpenVietGIS-CSRF':text(csrf.token)},method:'POST',
      cache:'no-store',mode:'same-origin',credentials:'same-origin',redirect:'error',signal,body:form});
    if(!res.ok){
      const body=(await res.json().catch(()=>null)??{}) as {code?:unknown;message?:unknown};
      const code=typeof body.code==='string'?body.code:'';
      // Conversion refusals reach the user as the server words them.
      const refusal=/^(?:CRS_MISMATCH|UNSUPPORTED_CRS|INVALID_KML|NULL_GEOMETRY)$/.test(code)&&typeof body.message==='string';
      throw new GisError(res.status,refusal?code+' · '+String(body.message).slice(0,300):
        res.status===422?'Không đọc được dữ liệu. Kiểm tra định dạng hoặc cấu trúc tệp.':
        messages[res.status]??'Không xác minh được lần tải lên.',code);
    }
    return object(await res.json());
  }
  async inspectSource(scope:GisScope,data:Row,signal:AbortSignal){
    return object(await this.request(projectPath(scope)+'/imports/inspect',signal,data));
  }
  async confirmSource(scope:GisScope,data:Row,signal:AbortSignal){
    const job=object(await this.request(projectPath(scope)+'/imports/confirm',signal,data));
    scoped(job,scope);
    check(job.kind==='import'&&job.operation_id===uuid(data.operation_id)&&job.source_asset_id===uuid(data.source_asset_id));
    const id=uuid(job.id);
    if(job.status!=='succeeded')return {id,status:text(job.status),layer:null};
    const layer=(await this.catalog(scope,signal)).layers.find(l=>l.id===job.target_layer_id);
    check(layer?.readable&&layer.sourceId===uuid(job.target_source_id)&&layer.name===data.layer_name);
    return {id,status:'succeeded',layer};
  }
  async uploadDrawing(scope:GisScope,file:File,signal:AbortSignal,existing?:{id:string;version:number}){
    check(file.size>0&&file.size<=8*1024*1024-8192&&/\.dxf$/i.test(file.name));
    const path=projectPath(scope)+'/cad/documents'+(existing?'/'+uuid(existing.id)+'/versions':'');
    const form=new FormData();
    form.set('file',file);
    if(existing)form.set('expected_version',String(existing.version));
    const csrf=object(await this.request('/auth/csrf',signal));
    const res=await this.send('/api/v1'+path,{headers:{Accept:'application/json','X-OpenVietGIS-CSRF':text(csrf.token)},method:'POST',
      cache:'no-store',mode:'same-origin',credentials:'same-origin',redirect:'error',signal,body:form});
    if(!res.ok)throw new GisError(res.status,res.status===409?'Phiên bản đã đổi. Hãy tải lại danh sách trước khi lưu.':
      res.status===422?'DXF không hợp lệ. Kiểm tra định dạng và tên tệp.':messages[res.status]??'Chưa xác minh được lần lưu. Hãy kiểm tra danh sách.');
    const row=object(await res.json()),id=uuid(row.id);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
    check((!existing||existing.id===id)&&row.version===(existing?.version??0)+1&&row.sha256===digest);
    return id;
  }
  async rasters(scope:GisScope,signal:AbortSignal){
    const row=object(await this.request(projectPath(scope)+'/raster/layers',signal));
    return items(row.items);
  }
  async computeRaster(scope:GisScope,mode:'layers'|'georeference'|'reports',form:FormData,signal:AbortSignal){
    let size=0;
    form.forEach(v=>{size+=typeof v==='string'?new TextEncoder().encode(v).length:v.size});
    if(size>8*1024*1024-8192)throw new GisError(413,'Tổng yêu cầu cần nhỏ hơn 8 MiB.');
    const csrf=object(await this.request('/auth/csrf',signal));
    const res=await this.send('/api/v1'+projectPath(scope)+'/raster/'+mode,{
      headers:{Accept:'application/json','X-OpenVietGIS-CSRF':text(csrf.token)},method:'POST',
      cache:'no-store',mode:'same-origin',credentials:'same-origin',redirect:'error',signal,body:form});
    if(!res.ok)throw new GisError(res.status,res.status===422?'Không xử lý được. Kiểm tra hệ tọa độ, băng và tham số.':
      messages[res.status]??'Không nhận được kết quả từ máy chủ raster.');
    return object(await res.json());
  }
  async rasterReport(scope:GisScope,method:RasterReportMethod,source:string,band:number,params:Row|undefined,signal:AbortSignal):Promise<RasterReport>{
    check(Number.isInteger(band)&&band>=1&&band<=16);
    const form=new FormData();
    form.set('method',method);form.set('source_id',uuid(source));form.set('band',String(band));
    if(params)form.set('params',JSON.stringify(params));
    const row=await this.computeRaster(scope,'reports',form,signal);
    check(row.method===method);
    if(method==='profile'){
      const samples=items(row.points).map(p=>{
        const [distance,lon,lat,elevation]=[p.distance_m,p.lon,p.lat,p.elevation_m];
        check(finite(distance)&&finite(lon)&&finite(lat)&&Math.abs(lon)<=180&&Math.abs(lat)<=90&&(elevation===null||finite(elevation)));
        return {distance,lon,lat,elevation};
      });
      check(samples.length>0);
      return {method,samples};
    }
    const collection=object(row.geojson),kinds=method==='streams'?['LineString']:['Polygon','MultiPolygon'];
    check(collection.type==='FeatureCollection');
    const features=items(collection.features).map(f=>{
      const geometry=object(f.geometry),properties=object(f.properties);
      check(f.type==='Feature'&&kinds.includes(geometry.type as string)&&lonLat(geometry.coordinates)&&
        (method==='streams'||finite(properties.value)));
      return {type:'Feature' as const,geometry:geometry as GisGeometry,properties};
    });
    return {method,geojson:{type:'FeatureCollection',features}};
  }
  async rasterTile(scope:GisScope,id:string,z:number,x:number,y:number,signal:AbortSignal){
    check([z,x,y].every(v=>Number.isSafeInteger(v)&&v>=0)&&z<=20&&x<2**z&&y<2**z);
    const res=await this.send('/api/v1'+projectPath(scope)+'/raster/layers/'+uuid(id)+'/tiles/'+z+'/'+x+'/'+y+'.png',{
      headers:{Accept:'image/png'},method:'GET',signal,cache:'no-store',credentials:'same-origin',mode:'same-origin',redirect:'error'});
    if(res.status===404)return null;
    if(!res.ok)throw new GisError(res.status,'Không thể đọc ô ảnh.');
    const blob=await res.blob();
    check(blob.type==='image/png'&&blob.size<=2*1024*1024);
    return blob;
  }
  async models(scope:GisScope,signal?:AbortSignal){
    const raw=object(await this.request(projectPath(scope)+'/processing/models',signal));
    return items(raw.items).filter(row=>{
      const graph=object(row.graph);
      return !items(graph.nodes).some(n=>n.c!=null||['band','ndvi','ndwi','ndbi','hillshade','slope','aspect','resample','mosaic','change','rgb','calculator'].includes(String(n.algorithm)));
    }).map(readModel);
  }
  async saveModel(scope:GisScope,model:Model,signal?:AbortSignal){
    const update=!!model.id;
    const body={name:model.name.trim(),graph:model.graph,...(update?{revision:model.revision}:{})};
    const result=readModel(await this.request(projectPath(scope)+'/processing/models'+(update?'/'+uuid(model.id):''),signal,body,update?'PUT':'POST'));
    check(!update||result.id===model.id&&result.revision===model.revision+1);
    check(result.name===body.name&&result.graph.nodes.length===body.graph.nodes.length);
    return result;
  }
  async algorithms(scope:GisScope,signal?:AbortSignal):Promise<Algorithm[]>{
    const result=object(await this.request(projectPath(scope)+'/processing/algorithms',signal));
    const list=items(result.items).filter(r=>r.provider_id==='openvietgis'&&r.category==='vector').map(algorithm);
    check(new Set(list.map(a=>a.id)).size===list.length);
    return list;
  }
  async jobs(scope:GisScope,signal?:AbortSignal){
    const result=object(await this.request(projectPath(scope)+'/processing/jobs?limit=50',signal));
    return items(result.items).map(row=>checkedJob(scope,row));
  }
  async processReceipt(scope:GisScope,plan:ProcessPlan,signal:AbortSignal){
    const result=object(await this.request(projectPath(scope)+'/processing/jobs?limit=50',signal));
    const found=items(result.items).filter(r=>r.operation_id===plan.operation);
    check(found.length<=1);
    return found.length?checkedJob(scope,found[0],plan):undefined;
  }
  async process(scope:GisScope,plan:ProcessPlan,signal?:AbortSignal):Promise<Job>{
    const {algorithm,input,overlay,name,parameters,operation}=plan;
    check(algorithm.pair===!!overlay&&overlay?.id!==input.id&&(!overlay||overlay.nativeCrs===input.nativeCrs)&&name.trim().length>0&&name.trim().length<=120);
    const payload={algorithm_id:algorithm.id,input_layer_id:uuid(input.id),expected_input:sourcePin(scope,input),
      overlay_layer_id:overlay?uuid(overlay.id):undefined,expected_overlay:overlay?sourcePin(scope,overlay):undefined,
      parameters,output_name:name.trim(),operation_id:uuid(operation),execute_now:true};
    const raw=await this.request(projectPath(scope)+'/processing/jobs',signal,payload);
    return checkedJob(scope,raw,plan);
  }
  async changeJob(scope:GisScope,job:Job,action:'retry'|'cancel',signal?:AbortSignal){
    check(action==='retry'||action==='cancel');
    const raw=await this.request(projectPath(scope)+'/processing/jobs/'+uuid(job.id)+'/'+action,signal,{});
    const next=checkedJob(scope,raw);
    check(next.id===job.id&&next.op===job.op&&next.algorithm===job.algorithm);
    return next;
  }
  async readMap(scope:GisScope,signal?:AbortSignal):Promise<ProjectMap>{
    const data=object(await this.request(projectPath(scope)+'/map',signal));
    scoped(data,scope);
    return {...scope,id:uuid(data.map_id),revision:revision(data.configuration_revision),config:configuration(data.configuration)};
  }
  async saveMap(scope:GisScope,change:MapChange,signal?:AbortSignal){
    const {base,operation,layers,view}=change;
    check(base.projectId===scope.projectId && base.organizationId===scope.organizationId);
    check(view.mode==='set'||view.mode==='clear'||view.mode==='preserve');
    const payload={operation_id:uuid(operation),expected_revision:revision(base.revision),basemap:'grid',
      layers:references(layers),default_viewpoint:view.mode==='set'?{mode:'set',value:viewpoint(view.value)}:{mode:view.mode}};
    const result=await this.request(projectPath(scope)+'/map',signal,payload,'PUT');
    return receipt(result,change);
  }
  async mapReceipt(scope:GisScope,change:MapChange,signal?:AbortSignal){
    check(change.base.projectId===scope.projectId && change.base.organizationId===scope.organizationId);
    return receipt(await this.request(projectPath(scope)+'/map/operations/'+uuid(change.operation),signal),change);
  }
  async mapHistory(scope:GisScope,id:string,after:number,signal?:AbortSignal){
    const query='?limit=20'+(after?'&after_revision='+revision(after):'');
    const result=object(await this.request(projectPath(scope)+'/map/history'+query,signal));
    let last=after||Infinity;
    const revisions:ProjectRevision[]=items(result.items).map(row=>{
      const n=revision(row.configuration_revision);
      check(row.map_id===uuid(id) && row.prior_revision===n-1 && n>0 && n<last);
      last=n;
      const when=text(row.created_at);
      check(Number.isFinite(Date.parse(when)));
      return {revision:n,actor:text(row.actor_display_snapshot),when,config:configuration(row.after_configuration)};
    });
    const next=result.next_after_revision;
    check(next===null || (revisions.length>0 && next===last));
    return {revisions,next};
  }
  async layers(scope: GisScope, signal?: AbortSignal): Promise<GisLayer[]> {
    return (await this.catalog(scope,signal)).layers;
  }
  async rights(scope:GisScope,signal:AbortSignal){
    const data=object(await this.request('/organizations/'+uuid(scope.organizationId)+'/effective-permissions?project_id='+uuid(scope.projectId),signal));
    check(Array.isArray(data.permissions));
    return {edit:data.permissions.includes('project.edit'),manage:data.permissions.includes('project.manage')};
  }
  async approvedHosts(scope:GisScope,signal:AbortSignal){
    const data=object(await this.request('/organizations/'+uuid(scope.organizationId)+'/external-sources/allowlist',signal));
    return items(data.items).flatMap(r=>{
      check(r.organization_id===scope.organizationId&&Array.isArray(r.allowed_schemes)&&Array.isArray(r.allowed_ports));
      if(!r.enabled||!r.allowed_schemes.includes('https'))return [];
      return [{id:uuid(r.id),host:text(r.hostname),ports:r.allowed_ports.map(p=>{
        check(typeof p==='number'&&Number.isInteger(p)&&p>0&&p<=65535);return p;
      })}];
    });
  }
  async connectSource(scope:GisScope,input:{host:string;name:string;url:string;protocol:string;layer:string;attribution:string;license:string;code:number},signal:AbortSignal){
    const hosts=await this.approvedHosts(scope,signal);
    const target=hosts.find(h=>h.id===input.host);
    let url:URL|undefined;
    try{url=new URL(input.url)}catch{}
    if(!url||!target||url.hostname!==target.host||!target.ports.includes(Number(url.port||443))||
       !/^https:\/\/[a-zA-Z0-9.-]+(:[0-9]+)?(\/[^?#\\\s]*)?$/.test(input.url))
      throw new GisError(422,'Chọn URL HTTPS đúng tên miền và cổng đã cấp, không kèm khóa hay tham số.');
    check(['wms','wmts_xyz','wfs_ogc_features','cog_geotiff'].includes(input.protocol)&&[4326,3857,4756,5899].includes(input.code));
    const row=object(await this.request(projectPath(scope)+'/external-sources',signal,{
      allowlist_id:target.id,name:text(input.name.trim()),protocol:input.protocol,endpoint_url:input.url,
      layer_identifier:text(input.layer.trim()),attribution:text(input.attribution.trim()),license_text:text(input.license.trim()),crs_codes:[input.code]}));
    scoped(row,scope);
    return uuid(row.id);
  }
  async lifecycle(scope:GisScope,source:ProviderSource,action:'revoke'|'invalidate-cache',signal:AbortSignal){
    const fresh=(await this.connections(scope,signal)).find(r=>r.id===source.id);
    if(!fresh||fresh.generation!==source.generation||source.organizationId!==scope.organizationId||source.projectId!==scope.projectId)
      throw new GisError(409,'Kết nối đã thay đổi. Hãy làm mới.');
    await this.request(projectPath(scope)+'/external-sources/'+uuid(source.id)+'/'+action,signal,{});
  }
  async publications(scope:GisScope,signal:AbortSignal){
    const result=object(await this.request(projectPath(scope)+'/ogc/publications',signal));
    check(Array.isArray(result.layer_ids));
    return result.layer_ids.map(uuid);
  }
  async publish(scope:GisScope,id:string,published:boolean,signal:AbortSignal){
    const [rights,list]=await Promise.all([this.rights(scope,signal),this.publications(scope,signal)]);
    if(!rights.manage||list.includes(id)===published)throw new GisError(409,'Quyền hoặc trạng thái đã thay đổi. Hãy làm mới.');
    await this.request(projectPath(scope)+'/ogc/publications/'+uuid(id),signal,{published},'PUT');
    const after=await this.publications(scope,signal);
    if(after.includes(id)!==published)throw new GisError(409,'Không xác nhận được trạng thái công bố. Hãy làm mới.');
    return after;
  }
  // OGC-only tokens: a service principal with a project viewer grant and credentials with an empty permission ceiling.
  async ogcTokens(scope:GisScope,signal:AbortSignal){
    const org='/organizations/'+uuid(scope.organizationId);
    const [grants,principals]=await Promise.all([this.request(org+'/grants',signal),this.request(org+'/service-principals',signal)]);
    const mine=(row:Row)=>{check(row.organization_id===scope.organizationId);return row};
    const names=new Map(items(principals).map(mine).filter(p=>p.status==='active').map(p=>[uuid(p.id),text(p.name)]));
    const ids=new Set(items(grants).map(mine).filter(g=>g.subject_kind==='service_principal'&&g.scope_kind==='project'&&
      g.project_id===scope.projectId&&g.role==='viewer'&&g.revoked_at==null).map(g=>uuid(g.subject_id)).filter(id=>names.has(id)));
    return Promise.all([...ids].map(async id=>({id,name:names.get(id)!,credentials:
      items(await this.request(org+'/service-principals/'+id+'/credentials',signal))
        .filter(c=>Array.isArray(c.permission_ceiling)&&!c.permission_ceiling.length)
        .map(c=>({id:uuid(c.id),name:text(c.name),prefix:text(c.prefix),revoked:c.revoked_at!=null}))})));
  }
  async createOgcToken(scope:GisScope,name:string,signal:AbortSignal){
    const org='/organizations/'+uuid(scope.organizationId),label=name.trim();
    if(!label||label.length>200)throw new GisError(422,'Nhập tên token, tối đa 200 ký tự.');
    const principal=object(await this.request(org+'/service-principals',signal,{name:label,description:'OGC · '+uuid(scope.projectId)}));
    check(principal.organization_id===scope.organizationId&&principal.status==='active');
    const id=uuid(principal.id);
    const grant=object(await this.request(org+'/grants',signal,{subject_kind:'service_principal',subject_id:id,
      scope_kind:'project',project_id:scope.projectId,role:'viewer'}));
    check(grant.organization_id===scope.organizationId&&grant.project_id===scope.projectId&&grant.subject_id===id&&
      grant.scope_kind==='project'&&grant.role==='viewer');
    const credential=object(await this.request(org+'/service-principals/'+id+'/credentials',signal,{name:label,permission_ceiling:[]}));
    check(Array.isArray(credential.permission_ceiling)&&!credential.permission_ceiling.length);
    return {principal:id,credential:uuid(credential.id),secret:text(credential.secret)};
  }
  async revokeOgcToken(scope:GisScope,principal:string,credential:string,signal:AbortSignal){
    await this.request('/organizations/'+uuid(scope.organizationId)+'/service-principals/'+uuid(principal)+
      '/credentials/'+uuid(credential)+'/revoke',signal,{});
  }
  async providers(scope:GisScope,signal:AbortSignal){
    const data=object(await this.request(projectPath(scope)+'/processing/algorithms',signal));
    return items(data.items).map(r=>({
      id:text(r.id),name:text(r.name),provider:text(r.provider_id),label:text(r.provider_name),
      version:typeof r.provider_version==='string'?r.provider_version:typeof r.version==='string'?r.version:null,
      inputs:r.required_inputs,params:r.parameters_schema,outputs:r.outputs??r.output_schema??r.output_type,
      category:text(r.category),disabled:r.available===false||r.enabled===false
    }));
  }
  async addresses(scope:GisScope,signal:AbortSignal){
    const load=async(leaf:string)=>{
      const data=object(await this.request(projectPath(scope)+'/modules/house-numbering/'+leaf,signal));
      return items(data.items).map(r=>{scoped(r,scope);return r});
    };
    const [areas,routes,rules,buildings]=await Promise.all(['areas','routes','rules','buildings'].map(load));
    const names=new Map(routes.map(r=>[uuid(r.id),text(r.name)]));
    return {areas:areas.map(r=>text(r.name)),routes:[...names.values()],rules:rules.length,
      buildings:buildings.map(r=>({id:uuid(r.id),route:r.route_id?names.get(uuid(r.route_id)):undefined,
        number:r.current_number?text(r.current_number):'',kind:r.number_kind?text(r.number_kind):''}))};
  }
  async connections(scope:GisScope,signal:AbortSignal):Promise<ProviderSource[]>{
    const data=object(await this.request(projectPath(scope)+'/external-sources',signal));
    const connections=items(data.items);
    const ids=new Set<string>();
    return connections.flatMap(row=>{
      scoped(row,scope);
      if(row.lifecycle!=='active'||row.read_only!==true)return [];
      const id=uuid(row.id);
      check(!ids.has(id)&&Array.isArray(row.crs_codes)&&row.crs_codes.every(c=>Number.isInteger(c)&&c>0));
      ids.add(id);
      return [{...scope,id,name:text(row.name),layer:text(row.layer_identifier),protocol:text(row.protocol),
        codes:row.crs_codes as number[],generation:revision(row.cache_generation)}];
    });
  }
  async previewConnection(scope:GisScope,source:ProviderSource,signal:AbortSignal):Promise<ProviderSample>{
    check(scope.organizationId===source.organizationId&&scope.projectId===source.projectId);
    const entry=object(await this.request(projectPath(scope)+'/external-sources/'+uuid(source.id)+'/preview',signal,{}));
    check(entry.connection_id===source.id&&entry.cache_generation===source.generation&&entry.scope==='operator_approved_sample'&&
      entry.availability==='available'&&entry.layer_identifier===source.layer&&typeof entry.crs==='number'&&source.codes.includes(entry.crs));
    const base={crs:entry.crs,attribution:text(entry.attribution),license:text(entry.license_text)};
    if(typeof entry.image_png_base64==='string'){
      const png=entry.image_png_base64;
      check(png.length<12_000_000&&png.startsWith('iVBORw0KGgo')&&/^[A-Za-z0-9+/]+={0,2}$/.test(png));
      return {...base,features:[],image:'data:image/png;base64,'+png};
    }
    const fc=object(entry.feature_collection);
    check(entry.crs===4326&&fc.type==='FeatureCollection');
    const features=items(fc.features).map((f,index):GisFeature=>{
      check(f.type==='Feature');
      const shape=f.geometry==null?null:object(f.geometry);
      if(shape)check(Array.isArray(shape.coordinates));
      return {type:'Feature',id:String(index+1),properties:object(f.properties??{}),
        geometry:shape?{type:text(shape.type),coordinates:shape.coordinates}:null};
    });
    return {...base,features};
  }
  async team(layer:GisLayer,id:string,signal?:AbortSignal){
    const root=projectPath(layer)+'/collaboration/';
    const source=uuid(layer.sourceId), feature=featureId(id);
    const list=async(path:string)=>items(object(await this.request(root+path,signal)).items);
    const [actor,members,comments,tasks,reviews]=await Promise.all([this.session(signal),list('members'),
      list('comments?source_id='+source+'&feature_id='+feature),list('tasks'),list('reviews')]);
    const linked=(r:Row)=>r.source_id===source&&r.feature_id===feature;
    return {me:actor.id, members:members.map(r=>({id:uuid(r.id),name:text(r.display_name)})),
      comments:comments.filter(linked).map(r=>({id:uuid(r.id),name:text(r.author_name),body:text(r.body),at:text(r.created_at)})),
      full:tasks.length===200,tasks:tasks.filter(linked).map(r=>({id:uuid(r.id),title:text(r.title),
        assignee:text(r.assignee_name),allowed:r.creator_id===actor.id||r.assignee_id===actor.id,
        status:text(r.status),revision:revision(r.revision),due:typeof r.due_date==='string'?r.due_date:''})),
      reviews:reviews.filter(r=>r.source_id===source&&r.content_revision===layer.contentRevision)
        .map(r=>({id:uuid(r.id),change:uuid(r.changeset_id),owner:uuid(r.assignee_user_id),status:text(r.status),
          note:typeof r.decision_note==='string'?r.decision_note:''}))};
  }
  async teamWrite(layer:GisLayer,id:string,action:TeamAction,signal?:AbortSignal){
    const base=projectPath(layer)+'/collaboration/', link={source_id:uuid(layer.sourceId),feature_id:featureId(id)};
    switch(action.kind){
      case 'comment':return this.request(base+'comments',signal,{...link,body:text(action.body.trim())});
      case 'task':return this.request(base+'tasks',signal,{...link,title:text(action.title.trim()),
        assignee_id:uuid(action.user),priority:'normal',due_date:action.due||undefined});
      case 'status':return this.request(base+'tasks/'+uuid(action.id),signal,
        {revision:revision(action.revision),status:action.status},'PATCH');
      case 'review':return this.request(base+'reviews',signal,{changeset_id:uuid(action.change),assignee_user_id:uuid(action.user)});
      case 'decision':return this.request(base+'reviews/'+uuid(action.id)+'/decide',signal,
        {status:action.status,decision_note:action.note.trim()});
    }
  }
  // SPEC 085 edit leases last 45 s; posting the same token again renews one.
  async editLocks(scope:GisScope,signal?:AbortSignal){
    return items(object(await this.request(projectPath(scope)+'/collaboration/edit-locks',signal)).items).map(r=>({
      source:uuid(r.source_id),feature:featureId(r.feature_id),actor:uuid(r.actor_id),
      name:typeof r.actor_name==='string'&&r.actor_name?r.actor_name:'Người dùng khác',expires:text(r.expires_at)}));
  }
  async lockFeature(layer:GisLayer,id:string,token:string,signal?:AbortSignal){
    await this.request(projectPath(layer)+'/collaboration/edit-locks',signal,
      {source_id:uuid(layer.sourceId),feature_id:featureId(id),token:uuid(token)});
  }
  async unlockFeature(layer:GisLayer,id:string,token:string,signal?:AbortSignal){
    await this.request(projectPath(layer)+'/collaboration/edit-locks/release',signal,
      {source_id:uuid(layer.sourceId),feature_id:featureId(id),token:uuid(token)});
  }
  // Older servers reject an unknown lease_token field, so send one only when they announce it.
  async leaseTokens(scope:GisScope,signal?:AbortSignal){
    return object(await this.request(projectPath(scope)+'/editing/capabilities',signal)).lease_token===true;
  }
  presenceUrl(scope:GisScope,page:{protocol:string;host:string}){
    return (page.protocol==='https:'?'wss://':'ws://')+page.host+'/api/v1'+projectPath(scope)+'/collaboration/presence';
  }
  async plugins(scope:GisScope,signal?:AbortSignal){
    const org='/organizations/'+uuid(scope.organizationId)+'/extensions/';
    const list=async(path:string)=>items(object(await this.request(path,signal)).items);
    const [official,manifests,active]=await Promise.all([list(org+'official'),list(org+'manifests'),
      list(projectPath(scope)+'/extensions/activations')]);
    const shared=(r:Row)=>({key:text(r.extension_key),version:text(r.version),name:text(r.display_name),
      description:typeof r.description==='string'?r.description:''});
    return {official:official.map(r=>({...shared(r),capabilities:r.capabilities})),
      manifests:manifests.map(r=>{
        check(r.organization_id===scope.organizationId&&Array.isArray(r.permissions));
        return {...shared(r),id:uuid(r.id),enabled:r.enabled===true,permissions:r.permissions.map(text),
          api:text(r.api_compatibility),requirements:r.dependencies};
      }),
      active:active.map(r=>({id:uuid(r.id),key:text(r.extension_key),manifest:uuid(r.manifest_id),revision:revision(r.revision),
        version:text(r.manifest_version),status:text(r.status),incompatible:r.runtime_compatible===false}))};
  }
  async pluginWrite(scope:GisScope,a:PluginAction,signal?:AbortSignal){
    const root=projectPath(scope)+'/extensions/activations';
    switch(a.kind){
      case 'register':
        check(/^[a-z][a-z0-9_.-]{0,95}$/.test(a.key));
        return this.request('/organizations/'+uuid(scope.organizationId)+'/extensions/official/'+a.key+'/register',signal,{});
      case 'activate':return this.request(root,signal,{manifest_id:uuid(a.target)});
      case 'transition':return this.request(root+'/'+uuid(a.id)+'/transition',signal,
        {expected_manifest_id:uuid(a.before),target_manifest_id:uuid(a.target)});
      case 'deactivate':return this.request(root+'/'+uuid(a.id)+'/deactivate',signal,{});
    }
  }
  async resolveSource(scope:GisScope,id:string,signal:AbortSignal){
    // A probe must not overwrite the session's loaded access snapshot.
    const result=await new GisClient(this.send).layers(scope,signal);
    const current=result.find(r=>r.id===id);
    if(!current?.readable)throw new GisError(403,'Không còn quyền đọc lớp đã chọn.','LAYER_READ_REVOKED');
    return current;
  }
  async projectSources(scope:GisScope,after:string|null,signal?:AbortSignal){
    const path=projectPath(scope)+'/spatial/sources?limit=100'+(after?'&after_id='+uuid(after):'');
    const page=object(await this.request(path,signal));
    scoped(page,scope);
    const sources=items(page.items).map(row=>{
      scoped(row,scope);
      const schema=object(row.schema);
      return {active:row.lifecycle==='active',id:uuid(row.id),name:text(row.name),kind:text(row.kind),state:text(row.validation_state),
        geometry:typeof schema.geometry_family==='string'?schema.geometry_family:'',
        count:typeof row.feature_count==='number'?row.feature_count:null,
        crs:row.stored_crs==null?null:String(object(row.stored_crs).code??''),
        fields:items(schema.fields).map(f=>({id:text(f.field_id),name:text(f.name),type:text(f.type)}))};
    });
    const next=page.next_after_id==null?null:uuid(page.next_after_id);
    check(next===null||next!==after);
    return {sources,next};
  }
  async catalog(scope: GisScope, signal?: AbortSignal) {
    const base = projectPath(scope);
    const permissions = object(await this.request('/organizations/' + scope.organizationId +
      '/effective-permissions?project_id=' + scope.projectId, signal));
    const edit = Array.isArray(permissions.permissions) && permissions.permissions.includes('project.edit');
    const layers: GisLayer[] = [];
    const cursors = new Set<string>();
    let after = '';
    do {
      const page = object(await this.request(base + '/layers?limit=100' + (after ? '&after_id=' + after : ''), signal));
      scoped(page, scope);
      layers.push(...items(page.items).map(row => parseLayer(row, scope, edit)));
      after = page.next_after_id == null ? '' : uuid(page.next_after_id);
      check(!after || !cursors.has(after));
      cursors.add(after);
    } while (after);
    return {layers,edit};
  }
  async attributePage(scope:GisScope,layer:GisLayer,options:AttributeOptions,signal:AbortSignal){
    const {base}=readQuery(scope,layer);
    const {filter,spatial,sort,descending,offset=0,fingerprint,reference}=options;
    const limit=100;
    check(Number.isSafeInteger(offset)&&offset>=0&&offset<=50000&&offset%limit===0);
    check(!offset||fingerprint);
    if(sort)check(layer.fields.some(f=>f.id===sort));
    const known=(f:AttributeFilter):boolean=>'conditions' in f?f.conditions.length>0&&f.conditions.length<=8&&f.conditions.every(known)
      :'condition' in f?known(f.condition):layer.fields.some(x=>x.id===f.field);
    if(filter)check(known(filter));
    if(reference){
      requireScope(scope,reference);
      check(reference.readable&&reference.id===spatial?.reference_layer_id);
    }else check(!spatial?.reference_layer_id);
    const page=object(await this.request(base+'/query',signal,{
      attribute_only:!spatial,attribute_filter:filter,spatial_filter:spatial,
      expected_content_revision:pin(layer.contentRevision),expected_schema_revision:pin(layer.schemaRevision),
      expected_query_fingerprint:fingerprint?pin(fingerprint):undefined,limit,offset,
      sort_field:sort||undefined,sort_direction:descending?'desc':'asc',
    }));
    const matches=(p:Row,l:GisLayer)=>p.layer_id===l.id&&p.source_id===l.sourceId&&
      p.schema_revision===l.schemaRevision&&p.content_revision===l.contentRevision&&p.stored_crs===l.nativeCrs;
    const hash=pin(page.query_fingerprint);
    check(matches(page,layer)&&(!fingerprint||hash===fingerprint));
    check(reference?matches(object(page.reference_pin),reference):page.reference_pin==null);
    check(spatial?page.attribute_only!==true:page.attribute_only===true);
    const total=page.total_count;
    check(typeof total==='number'&&Number.isSafeInteger(total)&&total>=offset&&total<=50000);
    const rows=items(page.items),keys=page.selection_feature_ids;
    check(page.limit===limit&&page.offset===offset&&rows.length===Math.min(limit,total-offset)
      &&page.has_more===(offset+rows.length<total));
    check(Array.isArray(keys)&&keys.length===rows.length&&new Set(keys).size===keys.length);
    const result=rows.map((row,i)=>{
      const id=featureId(row.feature_id),properties=object(row.attributes);
      check(id===keys[i]&&Object.keys(properties).length===layer.fields.length);
      for(const field of layer.fields){
        const value=properties[field.id];
        check(Object.hasOwn(properties,field.id)&&(value===null?field.nullable:
          typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value)));
      }
      if(spatial)check(object(row.geometry).type===layer.geometryType);
      else check(row.geometry===null);
      // Query rows cannot be used as map geometry or sent as edits.
      return {id,properties};
    });
    return {rows:result,total,offset,fingerprint:hash,more:page.has_more===true};
  }
  async displayExtent(scope:GisScope,layer:GisLayer,signal:AbortSignal){
    const {base,pins}=readQuery(scope,layer);
    const page=checkedRead(await this.request(base+'/display-extent?'+pins,signal),scope,layer);
    if(page.state==='empty'&&page.bounds===null)return null;
    check(page.state==='available');
    return bounds(page.bounds,true);
  }
  async viewport(scope:GisScope,layer:GisLayer,box:WindowBounds,signal:AbortSignal){
    const {base,pins}=readQuery(scope,layer);
    bounds(box,false).forEach((c,i)=>pins.set(['west','south','east','north'][i],String(c)));
    pins.set('limit','1000');
    const page=checkedRead(await this.request(base+'/viewport?'+pins,signal),scope,layer);
    check(page.complete===true&&page.limitation===null||page.complete===false&&
      ['position_limit','feature_limit','byte_limit'].includes(text(page.limitation)));
    const features:WindowFeature[]=items(page.items).map(row=>{
      const shape=object(row.geometry);
      check(Array.isArray(shape.coordinates)&&object(shape.coordinate_reference).code===4326);
      const type=text(shape.type);
      check(type===layer.geometryType);
      return {id:featureId(row.feature_id),geometry:{type,coordinates:shape.coordinates}};
    });
    check(features.length<=1000&&new Set(features.map(f=>f.id)).size===features.length);
    return {features,complete:page.complete};
  }
  async original(scope:GisScope,layer:GisLayer,id:string,signal:AbortSignal){
    const {base,pins}=readQuery(scope,layer);
    pins.set('response_crs','4326');pins.set('include_geometry','true');
    const page=checkedRead(await this.request(base+'/features/'+featureId(id)+'?'+pins,signal),scope,layer);
    const feature=parseFeature(object(page.feature));
    check(feature.id===id&&feature.geometry?.type===layer.geometryType);
    return feature;
  }
  // SPEC 086 FR-010: one feature in its stored CRS; any other reference is refused, never converted.
  async nativeFeature(layer:GisLayer,id:string,signal:AbortSignal){
    if(!layer.canNative)throw new GisError(403,'Không sửa được lớp này theo tọa độ gốc.');
    const {base,pins}=readQuery(layer,layer);
    pins.set('response_crs',String(layer.nativeCrs));pins.set('include_geometry','true');
    const page=checkedRead(await this.request(base+'/features/'+featureId(id)+'?'+pins,signal),layer,layer,layer.nativeCrs);
    const row=object(page.feature);
    check(row.geometry==null||object(object(row.geometry).coordinate_reference).code===layer.nativeCrs);
    const feature=parseFeature(row);
    check(feature.id===id);
    return feature;
  }
  async nativeSave(layer:GisLayer,feature:GisFeature,operationId:string,signal:AbortSignal){
    if(!layer.canNative||feature.geometry?.type!==layer.geometryType)throw new GisError(403,'Không sửa được hình học này theo tọa độ gốc.');
    await this.commit(layer,layer,operationId,{op_type:'update',feature_id:featureId(feature.id),geometry:feature.geometry},signal,'Sửa tọa độ gốc');
  }
  async features(scope: GisScope, layer: GisLayer, after?: string, signal?: AbortSignal, exporting=false): Promise<GisFeaturePage> {
    requireScope(scope, layer);
    if (!layer.readable) throw new GisError(403, 'Lớp này chưa thể đọc dữ liệu.');
    const query = new URLSearchParams({
      content_revision: pin(layer.contentRevision), schema_revision: pin(layer.schemaRevision),
      response_crs: '4326', include_geometry: 'true', limit: '500',
    });
    if (after) query.set('after_feature_id', featureId(after));
    const page=checkedRead(await this.request(projectPath(scope)+'/layers/'+uuid(layer.id)+'/features?'+query,signal),scope,layer);
    const features = items(page.items).map(row=>{
      if(exporting)check(row.geometry_state==='present'&&row.geometry!=null||row.geometry_state==='null'&&row.geometry==null);
      return parseFeature(row);
    });
    const next = page.next_after_feature_id == null ? null : featureId(page.next_after_feature_id);
    check(next === null || (next !== after && features.at(-1)?.id === next));
    return { features, next };
  }
  async planExport(layer:GisLayer,format:'geopackage'|'shapefile_zip',signal:AbortSignal,output=layer.nativeCrs){
    check(Number.isSafeInteger(output)&&output>0);
    check(layer.canExport);
    const input={layer_id:layer.id,content_revision:layer.contentRevision,schema_revision:layer.schemaRevision,
      output_format:format,output_crs:output};
    const p=object(await this.request(projectPath(layer)+'/exports/preview',signal,input));
    check(Object.entries(input).every(([k,v])=>p[k]===v)&&p.source_id===layer.sourceId&&
      p.feature_count===layer.featureCount&&p.confirmable===true&&p.source_crs===layer.nativeCrs);
    const fields=items(p.field_mappings).map(f=>({id:text(f.field_id),name:text(f.output_name)}));
    check(fields.every(f=>layer.fields.some(field=>field.id===f.id)));
    return {input,fields,operation:crypto.randomUUID(),fingerprint:pin(p.preview_fingerprint),
      notices:items(p.disclosures).map(d=>({code:text(d.code),message:text(d.message),required:d.requires_approval===true}))};
  }
  async binaryExport(layer:GisLayer,plan:Awaited<ReturnType<GisClient['planExport']>>,signal:AbortSignal){
    const base=projectPath(layer), {input,operation,fingerprint,notices}=plan;
    check(layer.canExport&&input.layer_id===layer.id&&input.content_revision===layer.contentRevision&&input.schema_revision===layer.schemaRevision);
    const job=object(await this.request(base+'/exports/confirm',signal,{...input,operation_id:operation,
      preview_fingerprint:fingerprint,approved_disclosures:notices.filter(n=>n.required).map(n=>n.code)}));
    scoped(job,layer);
    check(job.kind==='export'&&job.status==='succeeded'&&job.operation_id===operation&&job.target_source_id===layer.sourceId&&job.target_layer_id===layer.id);
    const path=base+'/artifacts/'+uuid(job.artifact_id);
    const artifact=object(await this.request(path,signal));
    scoped(artifact,layer);
    const bytes=artifact.byte_size,hash=pin(artifact.sha256);
    const mime=input.output_format==='geopackage'?'application/geopackage+sqlite3':'application/zip';
    check(artifact.id===job.artifact_id&&artifact.job_id===uuid(job.id)&&artifact.layer_id===layer.id&&artifact.source_id===layer.sourceId&&
      artifact.source_content_revision===layer.contentRevision&&artifact.source_schema_revision===layer.schemaRevision&&
      artifact.output_format===input.output_format&&artifact.output_crs===input.output_crs&&artifact.content_type===mime&&
      artifact.state==='ready'&&object(artifact.comparison_report).exported_feature_count===layer.featureCount&&
      typeof bytes==='number'&&Number.isSafeInteger(bytes)&&bytes>0&&bytes<=64*1024*1024);
    const response=await this.send('/api/v1'+path+'/download',{signal,method:'GET',credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store'});
    check(response.ok&&response.headers.get('content-type')?.split(';')[0]===mime&&response.headers.get('x-content-sha256')===hash);
    const reader=response.body?.getReader();
    check(reader);
    const buffer=new Uint8Array(bytes);
    let offset=0;
    for(;;){
      const part=await reader.read();
      if(part.done)break;
      if(offset+part.value.byteLength>bytes){await reader.cancel();throw Error('Kích thước tệp không khớp.')}
      buffer.set(part.value,offset);offset+=part.value.byteLength;
    }
    const digest=await crypto.subtle.digest('SHA-256',buffer);
    check(offset===bytes&&Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')===hash);
    return new Blob([buffer],{type:mime});
  }
  // Whole-layer FlatGeobuf (stored EPSG) or GeoParquet (EPSG:4326, from 4326 or 3857 layers) through the integration hub.
  async hubExport(layer:GisLayer,format:'flatgeobuf'|'geoparquet',signal:AbortSignal){
    check(layer.canExport);
    const output=format==='geoparquet'?4326:layer.nativeCrs;
    if(format==='geoparquet'&&layer.nativeCrs!==4326&&layer.nativeCrs!==3857)
      throw new GisError(422,'GeoParquet chỉ xuất lớp EPSG:4326 hoặc EPSG:3857. Chọn FlatGeobuf để giữ hệ gốc.');
    const mime=format==='flatgeobuf'?'application/flatgeobuf':'application/vnd.apache.parquet';
    const response=await this.send('/api/v1'+projectPath(layer)+'/integration-hub/adapters/qgis/layers/'+uuid(layer.id)+'/export?format='+format,
      {signal,method:'GET',headers:{Accept:mime},credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store'});
    if(!response.ok)throw new GisError(response.status,messages[response.status]??'Máy chủ chưa xuất được lớp.');
    const head=(name:string)=>response.headers.get(name),hash=head('x-content-sha256'),declared=head('content-length');
    check(head('content-type')?.split(';')[0]===mime&&typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash)&&
      head('x-openvietgis-crs')==='EPSG:'+output&&head('x-openvietgis-content-revision')===layer.contentRevision&&
      head('x-openvietgis-schema-revision')===layer.schemaRevision&&
      (layer.featureCount===null||head('x-openvietgis-feature-count')===String(layer.featureCount)));
    const buffer=new Uint8Array(await response.arrayBuffer());
    const digest=await crypto.subtle.digest('SHA-256',buffer);
    check(buffer.byteLength>0&&buffer.byteLength<=64*1024*1024&&(declared===null||Number(declared)===buffer.byteLength)&&
      Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')===hash);
    return new Blob([buffer],{type:mime});
  }
  async dataRules(scope:GisScope,signal?:AbortSignal):Promise<DataRules>{
    const row=object(await this.request(projectPath(scope)+'/editing/data-rules',signal));
    return {revision:revision(row.revision),document:object(row.document)};
  }
  /** Manager save pinned to the read revision. A 409 `RULES_REVISION_CONFLICT` or a 422
   * `INVALID_DATA_RULES` refusal keeps its body in `GisError.body`; the caller keeps the draft. */
  async saveDataRules(scope:GisScope,rules:DataRules,signal?:AbortSignal):Promise<DataRules>{
    const body={base_revision:revision(rules.revision),document:object(rules.document)};
    const row=object(await this.request(projectPath(scope)+'/editing/data-rules',signal,body,'PUT'));
    check(row.revision===rules.revision+1);
    return {revision:rules.revision+1,document:object(row.document)};
  }
  /** Read-only audit: the server scans at most 50 000 features and lists at most 500 violations. */
  async ruleViolations(layer:GisLayer,signal?:AbortSignal):Promise<RuleViolations>{
    const row=object(await this.request(projectPath(layer)+'/sources/'+uuid(layer.sourceId)+'/rule-violations',signal));
    const scanned=revision(row.scanned),list=items(row.items);
    check(row.source_id===layer.sourceId&&scanned<=50000&&list.length<=500&&typeof row.truncated==='boolean');
    return {scanned,truncated:row.truncated,items:list.map(v=>({featureId:featureId(v.feature_id),rule:text(v.rule),
      ...(v.field===undefined?{}:{field:text(v.field)}),message:text(v.message)}))};
  }
  async calculate(layer:GisLayer,input:CalculationInput,preview:boolean,signal?:AbortSignal){
    if(!layer.readable||!layer.canAttributes)throw new GisError(403,'Bạn không thể tính trường trên lớp này.');
    const {ids,field,expression}=input;
    if(!layer.fields.some(f=>f.id===field)||!expression.trim()||expression.length>500)
      throw new GisError(422,'Chọn trường nhận kết quả và nhập biểu thức tối đa 500 ký tự.');
    if(ids!==null&&(!Array.isArray(ids)||!ids.length||ids.length>20000||new Set(ids).size!==ids.length))
      throw new GisError(422,'Chọn từ 1 đến 20.000 đối tượng khác nhau.');
    const body={operation_id:uuid(input.operation),base_content_revision:pin(layer.contentRevision),
      base_schema_revision:pin(layer.schemaRevision),field,expression,dry_run:preview,
      ...(ids===null?{}:{feature_ids:ids.map(featureId)}),
      ...nativeAck(layer)};
    const path=projectPath(layer)+'/sources/'+uuid(layer.sourceId)+'/field-calculation';
    try{return parseCalculation(await this.request(path,signal,body),layer,input,preview);}
    catch(e){
      if(e instanceof GisError){
        const reason:Record<string,string>={
          INVALID_EXPRESSION:'Biểu thức không hợp lệ. Kiểm tra tên trường, dấu ngoặc và kiểu dữ liệu.',
          FIELD_CALCULATION_TOO_LARGE:'Vượt giới hạn 20.000 đối tượng. Hãy chọn hoặc lọc bớt.',
          FIELD_CALCULATED_BY_RULE:'Trường này được tính tự động theo quy tắc của lớp.',
          FIELD_CALCULATION_FAILED:'Không thể tính toàn bộ kết quả. Chưa ghi thay đổi nào.',
        };
        if(Object.hasOwn(reason,e.code))throw new GisError(e.status,reason[e.code],e.code);
      }
      throw e;
    }
  }
  async topologyErrors(layer:GisLayer,signal:AbortSignal){
    if(!layer.readable)throw new GisError(403,'Không có quyền xem lớp.');
    const result=object(await this.request(projectPath(layer)+'/sources/'+uuid(layer.sourceId)+'/topology-errors',signal));
    check(result.source_id===layer.sourceId);
    if(pin(result.content_revision)!==layer.contentRevision)throw new GisError(409,messages[409]);
    const rules=items(result.rules).map(r=>{
      check(typeof r.count==='number'&&Number.isInteger(r.count)&&r.count>=0&&r.count<=200&&typeof r.truncated==='boolean');
      return {id:text(r.id),kind:text(r.kind),count:r.count,truncated:r.truncated};
    });
    const byId=new Map(rules.map(r=>[r.id,r]));
    check(byId.size===rules.length);
    const counts=new Map<string,number>();
    const geometry=(value:unknown):GisGeometry=>{
      const o=object(value);
      check(Array.isArray(o.coordinates));return {type:text(o.type),coordinates:o.coordinates};
    };
    const issues=items(result.items).map(r=>{
      const rule=text(r.rule),kind=text(r.kind);
      check(byId.get(rule)?.kind===kind);
      counts.set(rule,(counts.get(rule)??0)+1);
      const fix=r.fix===null?null:object(r.fix);
      const id=r.feature_id===null?null:featureId(r.feature_id);
      const fixId=fix?featureId(fix.feature_id):null;
      if(fix)check(fixId===(kind==='must_not_overlap'?r.other:id)&&object(fix.geometry).type===layer.geometryType);
      return {id,fixId,rule,kind,other:r.other===null?null:featureId(r.other),
        location:r.geometry===null?null:geometry(r.geometry),fix:fix?geometry(fix.geometry):null};
    });
    check(rules.every(r=>(counts.get(r.id)??0)===r.count));
    return {rules,issues};
  }
  async geometryPreview(layer:GisLayer,action:'split'|'merge',ids:string[],blade:number[][],signal:AbortSignal){
    if(!layer.readable||!layer.canGeometry||layer.nativeCrs!==4326||
      (action==='split'?!layer.canCreate:!layer.canDelete))throw new GisError(403,'Không được chỉnh hình trên lớp này.');
    if(new Set(ids).size!==ids.length||ids.length>16||!['Polygon','LineString'].includes(layer.geometryType)||
      (action==='split'?ids.length!==1||blade.length<2||blade.length>64:ids.length<2||blade.length!==0)||
      blade.some(p=>p.length!==2||!p.every(Number.isFinite)||Math.abs(p[0])>180||Math.abs(p[1])>90))
      throw new GisError(422,'Kiểm tra tập chọn hoặc đường cắt (2–64 đỉnh).');
    const row=object(await this.request(projectPath(layer)+'/layers/'+uuid(layer.id)+'/geometry-preview',signal,{
      action,feature_ids:ids.map(featureId),content_revision:pin(layer.contentRevision),
      schema_revision:pin(layer.schemaRevision),blade,
    }));
    check(row.source_id===layer.sourceId&&row.content_revision===layer.contentRevision);
    const shapes=items(row.geometries);
    check(action==='split'?shapes.length>=2&&shapes.length<=16:shapes.length===1);
    return shapes.map(g=>{
      check(g.type===layer.geometryType&&Array.isArray(g.coordinates));
      return {type:layer.geometryType,coordinates:g.coordinates};
    });
  }
  // Return the committed revision so the next batch cannot overwrite a concurrent edit.
  async createOverlayBatch(layer:GisLayer,operation:string,rows:{id:string;geometry:GisGeometry;properties:Row}[],signal:AbortSignal){
    check(layer.canCreate&&layer.editable&&layer.nativeCrs===4326&&rows.length>0&&rows.length<=2000);
    const ops=rows.map(row=>{
      check(row.geometry.type===layer.geometryType&&Object.keys(row.properties).length===layer.fields.length&&
        layer.fields.every(f=>Object.hasOwn(row.properties,f.id)));
      return {op_type:'create',feature_id:featureId(row.id),geometry:row.geometry,properties:row.properties};
    });
    const receipt=await this.commit(layer,layer,uuid(operation),ops,signal,'Tạo lớp từ kết quả chồng lớp');
    return pin(receipt.resulting_content_revision);
  }
  async saveGeometryPlan(layer:GisLayer,ops:ShapeOperation[],operation:string,summary:string,signal:AbortSignal){
    if(!layer.readable||!layer.editable||layer.nativeCrs!==4326)throw new GisError(403,'Không thể ghi hình học.');
    if(!ops.length||ops.length>2000||new Set(ops.map(op=>op.id)).size!==ops.length)
      throw new GisError(422,'Chọn từ 1 đến 2.000 đối tượng khác nhau.');
    const operations=ops.map(op=>{
      const feature_id=featureId(op.id);
      if(op.kind==='delete'&&layer.canDelete)return {feature_id,op_type:'delete'};
      if(op.kind!=='delete'&&op.geometry.type===layer.geometryType){
        if(op.kind==='update'&&layer.canGeometry)return {feature_id,op_type:'update',geometry:op.geometry};
        if(op.kind==='create'&&layer.canCreate){
          check(layer.fields.every(f=>Object.hasOwn(op.properties,f.id))&&Object.keys(op.properties).length===layer.fields.length);
          return {feature_id,op_type:'create',geometry:op.geometry,properties:op.properties};
        }
      }
      throw new GisError(403,'Quyền biên tập hoặc kiểu hình không phù hợp.');
    });
    if(new TextEncoder().encode(JSON.stringify(operations)).length>8*1024*1024-2048)
      throw new GisError(422,'Giao dịch vượt 8 MiB.');
    const receipt=await this.commit(layer,layer,uuid(operation),operations,signal,summary);
    const row=checkedChange(layer,receipt,true);
    check(row.summary===summary&&matchesShapes(row,ops));
  }
  async geometryReceipt(layer:GisLayer,ops:ShapeOperation[],operation:string,signal:AbortSignal){
    const list=(await this.editHistory(layer,signal)).filter(r=>r.operation===operation);
    if(!list.length)return false;
    check(list.length===1&&list[0].base===layer.contentRevision&&!list[0].reverts);
    const row=await this.changeDetails(layer,list[0],signal);
    check(row.base===layer.contentRevision&&!row.reverts&&matchesShapes(row,ops));
    return true;
  }
  async editHistory(layer:GisLayer,signal?:AbortSignal){
    requireChange(layer);
    const path=projectPath(layer)+'/sources/'+uuid(layer.sourceId)+'/changesets?limit=200';
    const result=items(object(await this.request(path,signal)).items).map(r=>checkedChange(layer,r));
    check(result.length<=200&&new Set(result.map(r=>r.id)).size===result.length);
    return result;
  }
  async changeDetails(layer:GisLayer,entry:LayerChange,signal?:AbortSignal){
    requireChange(layer,entry);
    const row=checkedChange(layer,object(await this.request(projectPath(layer)+'/changesets/'+uuid(entry.id),signal)),true);
    check(row.id===entry.id&&row.operation===entry.operation&&row.count===entry.count&&row.result===entry.result);
    return row;
  }
  // A missing receipt (including a write outside the history window) is
  // inconclusive. Reconciliation never sends another mutation.
  async featureReceipt(layer:GisLayer,operation:string,action:'add'|'move'|'save'|'remove',target:GisFeature,signal?:AbortSignal){
    const candidates=(await this.editHistory(layer,signal)).filter(r=>r.operation===operation);
    if(!candidates.length)return false;
    const [entry]=candidates;
    check(entry.projectId===layer.projectId&&entry.organizationId===layer.organizationId&&entry.sourceId===layer.sourceId);
    check(candidates.length===1&&entry.count===1&&!entry.reverts&&entry.base===layer.contentRevision);
    const full=await this.changeDetails(layer,entry,signal);
    check(!full.reverts&&full.base===entry.base&&full.summary===entry.summary);
    const [op]=full.operations;
    check(op.feature===target.id&&op.kind===(action==='add'?'create':action==='remove'?'delete':'update'));
    if(action==='save'||action==='add'){
      const values=op.after;
      check(values&&Object.keys(values).length===Object.keys(target.properties).length
        &&Object.entries(target.properties).every(([k,v])=>Object.hasOwn(values,k)&&values[k]===v));
    }
    if(action==='move'||action==='add'){
      // GET history rounds GeoJSON to nine decimal places. Only compare
      // against this view, never use its coordinates for a write.
      const same=(a:unknown,b:unknown):boolean=>Array.isArray(a)
        ?Array.isArray(b)&&b.length===a.length&&a.every((x,i)=>same(x,b[i]))
        :typeof a==='number'&&typeof b==='number'&&Math.abs(a-b)<=1e-9;
      check(target.geometry&&op.afterGeometry?.type===target.geometry.type
        &&same(target.geometry.coordinates,op.afterGeometry.coordinates));
    }
    if(action==='remove')check(!op.after&&!op.afterGeometry);
    return true;
  }
  async reverse(layer:GisLayer,entry:LayerChange,operation:string,signal?:AbortSignal){
    requireChange(layer,entry);
    if(!layer.editable)throw new GisError(403,'Bạn không có quyền sửa lớp này.');
    if(entry.result!==layer.contentRevision)throw new GisError(409,messages[409]);
    if(isTableChange(entry)){
      if(!layer.canAttributes)throw new GisError(403,'Không có quyền sửa thuộc tính.');
      const full=await this.changeDetails(layer,entry,signal);
      check(full.base===entry.base&&full.summary===entry.summary&&!full.reverts);
      const updates=full.operations.map(op=>{
        if(op.kind!=='update'||!op.before||!op.after||
            JSON.stringify(op.beforeGeometry)!==JSON.stringify(op.afterGeometry))
          throw new GisError(422,'Giao dịch có thay đổi ngoài bảng thuộc tính.');
        return {id:op.feature,properties:op.before};
      });
      const summary=reversalMode(entry)+'_TABLE · '+uuid(entry.id);
      const receipt=await this.commit(layer,layer,uuid(operation),this.attributeOps(layer,updates),signal,summary);
      const row=checkedChange(layer,receipt,true);
      check(isReversal(row,entry,operation));
      return row;
    }
    const path=projectPath(layer)+'/changesets/'+uuid(entry.id)+'/revert';
    const payload={operation_id:uuid(operation),summary:reversalMode(entry)+' · '+entry.id};
    const row=checkedChange(layer,object(await this.request(path,signal,payload)),true);
    check(isReversal(row,entry,operation));
    return row;
  }
  async sendDelta(layer:GisLayer,id:string,items:{bits:number;feature:GisFeature}[],signal:AbortSignal,lease?:string){
    check(layer.readable&&layer.editable&&items.length>0&&items.length<=100);
    const ops=items.map(({bits,feature:f})=>{
      const feature_id=featureId(f.id);
      if(bits===8){check(layer.canDelete);return {op_type:'delete',feature_id}}
      check([1,2,3,7].includes(bits));
      if(bits===7)check(layer.canCreate);
      if(bits&1)check((bits===7||layer.canAttributes)&&layer.fields.every(field=>Object.hasOwn(f.properties,field.id)));
      if(bits&2)check((bits===7||layer.canGeometry)&&layer.nativeCrs===4326&&f.geometry?.type===layer.geometryType);
      return {op_type:bits===7?'create':'update',feature_id,...(bits&1?{properties:f.properties}:{}),...(bits&2?{geometry:f.geometry}:{})};
    });
    const receipt=await this.commit(layer,layer,id,ops,signal,'Đồng bộ thay đổi cục bộ',lease);
    return pin(receipt.resulting_content_revision);
  }
  async deltaReceipt(layer:GisLayer,id:string,base:string,items:{bits:number;feature:GisFeature}[],signal:AbortSignal){
    const matches=(await this.editHistory(layer,signal)).filter(r=>r.operation===id);
    if(matches.length!==1)return false;
    const entry=await this.changeDetails(layer,matches[0],signal);
    if(entry.base!==base||entry.reverts||entry.count!==items.length)return false;
    const same=(a:unknown,b:unknown):boolean=>Array.isArray(a)
      ?Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>same(v,b[i]))
      :typeof a==='number'&&typeof b==='number'&&Math.abs(a-b)<=1e-9;
    return items.every(({bits,feature:f})=>{
      const op=entry.operations.find(o=>o.feature===f.id);
      if(!op||op.kind!==(bits===7?'create':bits===8?'delete':'update'))return false;
      if(bits===8)return !op.after&&!op.afterGeometry;
      if(bits&1&&(!op.after||Object.keys(op.after).length!==Object.keys(f.properties).length||
        !Object.entries(f.properties).every(([k,v])=>op.after?.[k]===v)))return false;
      return !(bits&2)||!!f.geometry&&op.afterGeometry?.type===f.geometry.type&&same(f.geometry.coordinates,op.afterGeometry.coordinates);
    });
  }
  private async commit(scope: GisScope, layer: GisLayer, operationId: string, operation: Row|Row[], signal?: AbortSignal, summary?:string, lease?:string) {
    const operations=Array.isArray(operation)?operation:[operation];
    const first=operations[0];
    requireScope(scope, layer);
    if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(operationId)) throw new GisError(422, 'Mã thao tác không hợp lệ.');
    const response = object(await this.request(projectPath(scope) + '/sources/' + uuid(layer.sourceId) +
      '/changesets', signal, {
      operation_id: operationId, base_content_revision: pin(layer.contentRevision),
      base_schema_revision: pin(layer.schemaRevision), operations, ...nativeAck(layer), ...(lease?{lease_token:uuid(lease)}:{}),
      summary: summary??(first.op_type==='create'?'Thêm đối tượng':first.op_type==='delete'?'Xóa đối tượng':
        first.geometry?'Sửa hình học':'Sửa thuộc tính'),
    }));
    scoped(response, scope);
    uuid(response.id);
    check(response.operation_count === operations.length && response.operation_id === operationId && response.source_id === layer.sourceId &&
      response.base_content_revision === layer.contentRevision && response.status === 'committed');
    pin(response.resulting_content_revision);
    return response;
  }
  async updateAttributes(scope:GisScope,layer:GisLayer,rows:{id:string;properties:Row}[],operationId:string,signal:AbortSignal){
    await this.commit(scope,layer,operationId,this.attributeOps(layer,rows),signal,tableEdit);
  }
  private attributeOps(layer:GisLayer,rows:{id:string;properties:Row}[]){
    if(!layer.canAttributes||!layer.readable)throw new GisError(403,'Không có quyền sửa thuộc tính.');
    if(!rows.length||rows.length>2000||new Set(rows.map(r=>r.id)).size!==rows.length)
      throw new GisError(422,'Cần 1 đến 2.000 mã đối tượng khác nhau.');
    const operations=rows.map(({id,properties})=>{
      if(Object.keys(properties).length!==layer.fields.length||layer.fields.some(f=>!Object.hasOwn(properties,f.id)
        ||(properties[f.id]===null?!f.nullable:!['string','number','boolean'].includes(typeof properties[f.id]))
        ||typeof properties[f.id]==='number'&&!Number.isFinite(properties[f.id])))
          throw new GisError(422,'#'+id+' · Thuộc tính không khớp với lớp.');
      return {op_type:'update',feature_id:featureId(id),properties};
    });
    if(new TextEncoder().encode(JSON.stringify(operations)).length>8*1024*1024-2048)
      throw new GisError(422,'Giao dịch vượt 8 MiB. Hãy chọn ít dòng hơn.');
    return operations;
  }
  async save(scope: GisScope, layer: GisLayer, feature: GisFeature, operationId: string, signal?: AbortSignal) {
    if (!layer.canAttributes) throw new GisError(403, 'Bạn không thể sửa thuộc tính lớp này.');
    // Changesets replace the full attribute object, including nullable fields.
    if (layer.fields.some(f => !Object.hasOwn(feature.properties, f.id) || feature.properties[f.id] === undefined))
      throw new GisError(422, 'Thiếu thuộc tính. Hãy tải lại đối tượng trước khi sửa.');
    await this.commit(scope, layer, operationId, {
      op_type: 'update', feature_id: featureId(feature.id), properties: feature.properties,
    }, signal);
  }
  async restoreRows(scope:GisScope,layer:GisLayer,rows:GisFeature[],signal:AbortSignal){
    check(layer.canCreate&&layer.nativeCrs===4326&&layer.featureCount===0&&rows.length>0&&rows.length<=2000);
    const ops=rows.map(f=>{
      check(f.geometry?.type===layer.geometryType);
      return {op_type:'create',feature_id:featureId(f.id),properties:f.properties,geometry:f.geometry};
    });
    return this.commit(scope,layer,crypto.randomUUID(),ops,signal,'Khôi phục lớp từ bản sao');
  }
  async add(scope: GisScope, layer: GisLayer, feature: GisFeature, operationId: string, signal?: AbortSignal) {
    if (!layer.canCreate || layer.nativeCrs !== 4326) throw new GisError(403, 'Không thể thêm đối tượng trên lớp này.');
    if (feature.geometry?.type !== layer.geometryType) throw new GisError(422, 'Loại hình học không khớp với lớp.');
    await this.commit(scope, layer, operationId, {
      op_type: 'create', feature_id: featureId(feature.id), properties: feature.properties, geometry: feature.geometry,
    }, signal);
  }
  async move(scope: GisScope, layer: GisLayer, feature: GisFeature, operationId: string, signal?: AbortSignal) {
    if (!layer.canGeometry || layer.nativeCrs !== 4326) throw new GisError(403, 'Không thể thay đổi hình học trên lớp này.');
    if (feature.geometry?.type !== layer.geometryType) throw new GisError(422, 'Loại hình học không khớp với lớp.');
    await this.commit(scope, layer, operationId, {
      op_type: 'update', feature_id: featureId(feature.id), geometry: feature.geometry,
    }, signal);
  }
  async remove(scope: GisScope, layer: GisLayer, id: string, operationId: string, signal?: AbortSignal) {
    if (!layer.canDelete) throw new GisError(403, 'Bạn không thể xóa đối tượng trên lớp này.');
    await this.commit(scope, layer, operationId, { op_type: 'delete', feature_id: featureId(id) }, signal);
  }
}
