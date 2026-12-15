// OpenVietGIS api-rust v1. Cookies remain on the GIS origin. Layer pins describe
// the source snapshot, not a single feature or the order of a map's layers.
export type GisScope = { organizationId: string; projectId: string };
export type GisOrganization = { id: string; name: string };
export type GisProject = { id: string; name: string };
export type GisField = { id: string; name: string; type: string; nullable: boolean };
export type GisManualLayer = {
  name: string;
  geometryType: 'Point' | 'LineString' | 'Polygon';
  fields: GisField[];
};
export type GisLayer = GisScope & {
  id: string; name: string; sourceId: string; contentRevision: string; schemaRevision: string;
  readable: boolean; editable: boolean; canCreate: boolean; canDelete: boolean;
  canGeometry: boolean; canAttributes: boolean; geometryType: string; nativeCrs: number;
  fields: GisField[]; featureCount: number | null;
};
export type GisGeometry = { type: string; coordinates: unknown };
export type GisFeature = {
  type: 'Feature'; id: string; geometry: GisGeometry | null;
  properties: Record<string, unknown>; version?: number;
};
export type GisFeaturePage = { features: GisFeature[]; next: string | null };

export class GisError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code = '') {
    super(message);
    this.name = 'GisError';
    this.status = status;
    this.code = code;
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
function requireScope(scope: GisScope, layer: GisLayer) {
  if (layer.organizationId !== scope.organizationId || layer.projectId !== scope.projectId)
    throw new GisError(409, 'Lớp dữ liệu thuộc dự án khác. Hãy tải lại bản đồ.');
}

function parseLayer(row: Row, scope: GisScope, projectEdit: boolean): GisLayer {
  const source = object(row.source);
  const schema = object(source.schema);
  scoped(row, scope);
  scoped(source, scope);
  check(row.source_id === source.id && source.schema_revision === schema.schema_revision);
  const caps = items(row.capabilities);
  const can = (key: string) => caps.some(c => c.name === key && c.available === true && c.actor_authorized === true);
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
  return {
    ...scope, id: uuid(row.id), sourceId: uuid(source.id), name: text(row.name),
    geometryType: text(schema.geometry_family), nativeCrs,
    contentRevision: pin(source.content_revision), schemaRevision: pin(source.schema_revision),
    featureCount: typeof source.feature_count === 'number' ? source.feature_count : null,
    readable, editable: canCreate || canGeometry || canDelete || canAttributes,
    canAttributes, canCreate, canDelete, canGeometry,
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
function configuration(value:unknown):ProjectConfig {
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

export class GisClient {
  private readonly send: typeof fetch;
  constructor(send: typeof fetch = globalThis.fetch.bind(globalThis)) {
    this.send = send;
  }
  private async request(path: string, signal?: AbortSignal, body?: Row, write:'POST'|'PUT'='POST'): Promise<unknown> {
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
        : messages[res.status] ?? 'Dịch vụ GIS chưa xử lý được yêu cầu.';
      throw new GisError(res.status, message, typeof code === 'string' ? code : '');
    }
    check(value != null);
    return value;
  }
  loginUrl(returnTo = '/') {
    const safe = /^\/(?!\/)/.test(returnTo) && !/[\\\u0000-\u001f\u007f]|:\/\//.test(returnTo);
    return '/api/v1/auth/login/rauthy?return_to=' + encodeURIComponent(safe ? returnTo : '/');
  }
  async logout(signal?: AbortSignal): Promise<void> {
    await this.request('/auth/logout', signal, {});
  }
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
  async features(scope: GisScope, layer: GisLayer, after?: string, signal?: AbortSignal): Promise<GisFeaturePage> {
    requireScope(scope, layer);
    if (!layer.readable) throw new GisError(403, 'Lớp này chưa thể đọc dữ liệu.');
    const query = new URLSearchParams({
      content_revision: pin(layer.contentRevision), schema_revision: pin(layer.schemaRevision),
      response_crs: '4326', include_geometry: 'true', limit: '500',
    });
    if (after) query.set('after_feature_id', featureId(after));
    const page = object(await this.request(projectPath(scope) + '/layers/' + uuid(layer.id) + '/features?' + query, signal));
    const context = object(page.context);
    scoped(context, scope);
    check(context.layer_id === layer.id && context.source_id === layer.sourceId
      && context.content_revision === layer.contentRevision && context.schema_revision === layer.schemaRevision
      && context.geometry_included === true && object(context.response_crs).code === 4326);
    const features = items(page.items).map(parseFeature);
    const next = page.next_after_feature_id == null ? null : featureId(page.next_after_feature_id);
    check(next === null || (next !== after && features.at(-1)?.id === next));
    return { features, next };
  }
  private async commit(scope: GisScope, layer: GisLayer, operationId: string, operation: Row, signal?: AbortSignal) {
    requireScope(scope, layer);
    if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(operationId)) throw new GisError(422, 'Mã thao tác không hợp lệ.');
    const response = object(await this.request(projectPath(scope) + '/sources/' + uuid(layer.sourceId) +
      '/changesets', signal, {
      operation_id: operationId, base_content_revision: pin(layer.contentRevision),
      base_schema_revision: pin(layer.schemaRevision), operations: [operation],
    }));
    scoped(response, scope);
    uuid(response.id);
    check(response.operation_count === 1 && response.operation_id === operationId && response.source_id === layer.sourceId &&
      response.base_content_revision === layer.contentRevision && response.status === 'committed');
    pin(response.resulting_content_revision);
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
