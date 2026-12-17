// Browser-only contract fixtures for the Rust spatial catalog and changeset routes.
// Data is synthetic. No network beyond the server under test or real GIS credentials.
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const org = id(1), project = id(2), user = id(3);
const scope = { organization_id: org, project_id: project };
const orgPath = '/organizations/' + org;
const crs = { authority: 'EPSG', code: 4326, coordinate_order: 'xy', unit: 'degree', x_axis: 'longitude', y_axis: 'latitude' };
const fields = [{ field_id: 'name', name: 'Tên', type: 'text', nullable: false, ordinal: 0 }];
const schema = 'a'.repeat(64);

function layer(n, name, family, editable, items) {
  const layerId = id(n), sourceId = id(n + 10);
  return {
    items,
    wire: {
      ...scope, id: layerId, name, lifecycle: 'active', layer_revision: 1, source_id: sourceId,
      source: {
        ...scope, id: sourceId, name, kind: editable ? 'manual' : 'reference_fixture',
        lifecycle: 'active', validation_state: 'ready', stored_crs: crs, source_crs: crs,
        schema: { schema_revision: schema, fields, geometry_family: family, dimensions: 'XY', state: 'ready' },
        content_revision: String(n).padStart(64, '0'), schema_revision: schema, feature_count: items.length,
      },
      capabilities: ['metadata_read', 'feature_read', 'export', 'edit'].map(key => {
        const enabled = key !== 'edit' || editable;
        return { name: key, available: enabled, actor_authorized: enabled, technical_supported: enabled,
          required_permission: enabled ? key === 'edit' ? 'project.edit' : 'project.read' : null };
      }),
    },
  };
}

export function gisFixture() {
  const point = (key, name, coordinates) => ({
    feature_id: key, attributes: { name }, geometry_state: 'present', geometry: { type: 'Point', coordinates },
  });
  const layers = [
    layer(4, 'Điểm khảo sát', 'Point', true, [
      point('a', 'Mốc A', [108.438, 11.942]), point('b', 'Mốc B', [108.445, 11.939]),
    ]),
    layer(5, 'Ranh giới', 'Polygon', false, [{
      feature_id: 'boundary', attributes: { name: 'Khu khảo sát' }, geometry_state: 'present',
      geometry: { type: 'Polygon', coordinates: [[[108.432, 11.935], [108.451, 11.935],
        [108.451, 11.946], [108.432, 11.946], [108.432, 11.935]]] },
    }]),
  ];
  const writes = [];
  const receipts = new Map();
  const projects = [{ organization_id: org, id: project, workspace_id: null, name: 'Địa chính Đà Lạt', slug: 'da-lat', status: 'active' }];
  const state = { signedIn: true, readOnly: false, conflict: false, layers, writes, projects };
  const maps=new Map(),history=[],intents=new Map();
  const locks=new Map();
  Object.assign(state,{maps,history,locks});
  const manual = new Map();
  const token = 'csrf-local-gis-test';
  function respond(url, method = 'GET', headers = {}, payload) {
    const { pathname, searchParams } = new URL(url, 'http://localhost');
    const path = pathname.replace(/^\/api\/v1/, '');
    const out = (json, status = 200) => ({ status, json: structuredClone(json) });
    if (path === '/auth/providers') return out([{ id: 'rauthy', display_name: 'OpenViet ID', existing_accounts_only: true }]);
    if (!state.signedIn) return out({}, 401);
    if (method !== 'GET' && new Headers(headers).get('x-openvietgis-csrf') !== token) return out({}, 403);
    if (path === '/me') return out({ id: user, display_name: 'An Nguyễn', status: 'active', identity_provider: 'rauthy' });
    if (path === '/auth/csrf') return out({ token });
    if (path === '/auth/logout' && method === 'POST') { state.signedIn = false; return out(null, 204); }
    if (path === '/auth/logout-all' && method === 'POST') { state.signedIn = false; state.loggedOutEverywhere = true; return out(null, 204); }
    if (path === '/me/organizations') return out([{ id: org, name: 'Tổ chức khảo sát', slug: 'survey', status: 'active', role: 'member' }]);
    if (path === orgPath + '/projects') {
      if (method === 'GET') return out(projects);
      if (state.readOnly) return out({}, 403);
      if (projects.some(p => p.slug === payload.slug)) return out({}, 409);
      const row = { organization_id: org, id: id(2000 + projects.length), workspace_id: null,
        name: payload.name, slug: payload.slug, status: 'active' };
      projects.push(row);
      return out(row, 201);
    }
    const current = projects.find(p => path.startsWith(orgPath + '/projects/' + p.id + '/') ||
        (path === orgPath + '/effective-permissions' && searchParams.get('project_id') === p.id));
    if (!current) return out({}, 404);
    const scope = { organization_id: org, project_id: current.id };
    const projectPath = orgPath + '/projects/' + current.id;
    if (path === orgPath + '/effective-permissions') {
      return out({ permissions: state.readOnly ? ['project.read'] : ['project.read', 'project.edit'] });
    }
    // SPEC 085 edit leases: one token per feature for 45 s; another token gets FEATURE_LOCKED.
    // service-workspaces.mjs passes no request body; the server answers that with 422.
    if (path.startsWith(projectPath + '/collaboration/edit-locks') && method !== 'GET' && !payload) return out({}, 422);
    if (path === projectPath + '/collaboration/edit-locks') {
      if (method === 'GET') return out({ items: [...locks].map(([feature_id, l]) => ({ source_id: l.source, feature_id,
        actor_id: l.actor, actor_name: l.name, expires_at: l.expires })) });
      const held = locks.get(payload.feature_id);
      if (held && held.token !== payload.token) return out({ code: 'FEATURE_LOCKED' }, 409);
      locks.set(payload.feature_id, { source: payload.source_id, token: payload.token, actor: user, name: 'An Nguyễn',
        expires: new Date(Date.now() + 45000).toISOString(), renewals: held ? held.renewals + 1 : 0 });
      return out({});
    }
    if (path === projectPath + '/collaboration/edit-locks/release') {
      if (locks.get(payload.feature_id)?.token === payload.token) locks.delete(payload.feature_id);
      return out({ released: true });
    }
    const visible = layers.filter(l => l.wire.project_id === current.id);
    if(path===projectPath+'/spatial/sources'&&method==='GET'){
      return out({...scope,items:visible.map(l=>l.wire.source),next_after_id:null});
    }
    const root = projectPath + '/map';
    if(path===root || path.startsWith(root+'/')){
      if(!maps.has(current.id))maps.set(current.id,{
        map_id:id(8000+maps.size),...scope,configuration_revision:0,
        configuration:{basemap:'grid',layers:[],default_viewpoint:null},
      });
      const map=maps.get(current.id);
      const entries=history.filter(h=>h.map_id===map.map_id);
      const confirm=row=>out({map_id:row.map_id,configuration_revision:row.configuration_revision,operation_id:row.operation_id});
      if(path===root && method==='GET')return out(map);
      if(path===root+'/history' && method==='GET'){
        const before=Number(searchParams.get('after_revision')||Infinity);
        const size=Number(searchParams.get('limit')||20);
        const rows=entries.filter(r=>r.configuration_revision<before);
        return out({items:rows.slice(0,size),next_after_revision:rows.length>size?rows[size-1].configuration_revision:null});
      }
      if(state.readOnly)return out({},403);
      if(path.startsWith(root+'/operations/') && method==='GET'){
        const row=entries.find(r=>r.operation_id===path.split('/').at(-1));
        return row?confirm(row):out({},404);
      }
      if(path===root && method==='PUT'){
        const {operation_id,expected_revision,layers,default_viewpoint,basemap}=payload;
        const prior=entries.find(r=>r.operation_id===operation_id);
        if(prior)return intents.get(operation_id)===JSON.stringify(payload)?confirm(prior):out({},409);
        if(state.mapConflict || map.configuration_revision!==expected_revision)return out({code:'STALE_MAP_REVISION'},409);
        if(layers.some(l=>!visible.some(v=>v.wire.id===l.layer_id)))return out({},404);
        const after={layers,basemap,default_viewpoint:default_viewpoint.mode==='preserve'?map.configuration.default_viewpoint:default_viewpoint.value??null};
        if(map.configuration_revision && JSON.stringify(after)===JSON.stringify(map.configuration))return out({code:'NO_CHANGES'},409);
        const row={map_id:map.map_id,operation_id,configuration_revision:expected_revision+1,prior_revision:expected_revision,
          actor_type:'human',actor_id:user,actor_display_snapshot:'An Nguyễn',created_at:new Date().toISOString(),
          before_configuration:expected_revision?map.configuration:null,after_configuration:after};
        map.configuration=after;
        map.configuration_revision++;
        intents.set(operation_id,JSON.stringify(payload));
        history.unshift(row);
        if(state.loseReceipt){state.loseReceipt=false;return out({},503)}
        return confirm(row);
      }
      return out({},405);
    }
    if (path === projectPath + '/layers') return out({ ...scope, items: visible.map(l => l.wire), next_after_id: null });
    if (path === projectPath + '/layers/manual' && method === 'POST') {
      if (state.readOnly) return out({}, 403);
      const {operation_id, name, geometry_family, fields} = payload;
      const key = current.id + '/' + operation_id;
      if (!operation_id || !name || !Array.isArray(fields)) return out({}, 422);
      const previous = manual.get(key);
      if (previous) return previous.body === JSON.stringify(payload) ? out(previous.receipt, 201) : out({}, 409);
      const entry = layer(3000 + 20 * layers.length, name, geometry_family, true, []);
      Object.assign(entry.wire, scope);
      Object.assign(entry.wire.source, scope);
      entry.wire.source.schema.fields = fields.map((f, ordinal) => ({ ...f, ordinal }));
      layers.push(entry);
      const receipt = { operation_id, source_id: entry.wire.source_id, layer_id: entry.wire.id };
      manual.set(key, { body: JSON.stringify(payload), receipt });
      return out(receipt, 201);
    }
    for (const entry of visible) {
      const { wire, items } = entry;
      const source = wire.source;
      if (path === projectPath + '/layers/' + wire.id + '/features') {
        const pins = { content_revision: source.content_revision, schema_revision: schema };
        if (Object.entries(pins).some(([k, v]) => searchParams.get(k) !== v)) return out({ code: 'STALE_READ_PIN' }, 409);
        if (searchParams.get('response_crs') !== '4326') return out({}, 422);
        const after = searchParams.get('after_feature_id');
        const start = after ? 1 + items.findIndex(item => item.feature_id === after) : 0;
        if (after && start === 0) return out({}, 422);
        const page = items.slice(start, start + Number(searchParams.get('limit') || 100));
        return out({
          context: { ...scope, layer_id: wire.id, source_id: source.id, ...pins,
            geometry_included: true, response_crs: crs, transformation: null },
          items: page, next_after_feature_id: start + page.length < items.length ? page.at(-1).feature_id : null,
        });
      }
      if (path !== projectPath + '/sources/' + source.id + '/changesets' || method !== 'POST') continue;
      if (state.readOnly || source.kind === 'reference_fixture') return out({}, 403);
      const { operation_id, base_content_revision, base_schema_revision, operations } = payload;
      if (!operation_id || operations?.length !== 1) return out({}, 422);
      const previous = receipts.get(operation_id);
      if (previous) return previous.body === JSON.stringify(payload) ? out(previous.receipt, 201) : out({}, 409);
      const lease = locks.get(operations[0].feature_id);
      if (lease && lease.actor !== user) return out({ code: 'FEATURE_LOCKED' }, 409);
      if (state.conflict || base_content_revision !== source.content_revision || base_schema_revision !== schema)
        return out({ code: 'CONTENT_REVISION_CONFLICT' }, 409);
      const op = operations[0];
      const index = items.findIndex(item => item.feature_id === op.feature_id);
      if (op.op_type === 'create') {
        if (index >= 0 || !op.geometry || !op.properties?.name) return out({}, 422);
        items.push({ feature_id: op.feature_id, attributes: op.properties, geometry_state: 'present', geometry: op.geometry });
      } else if (index < 0) return out({}, 404);
      else if (op.op_type === 'delete') items.splice(index, 1);
      else if (op.op_type === 'update') {
        if (op.properties) items[index].attributes = op.properties;
        if (op.geometry) items[index].geometry = op.geometry;
      } else return out({}, 422);
      writes.push(structuredClone(payload));
      source.content_revision = String(100 + writes.length).padStart(64, '0');
      source.feature_count = items.length;
      const receipt = { ...scope, id: id(100 + writes.length), source_id: source.id, status: 'committed',
        operation_id, base_content_revision, resulting_content_revision: source.content_revision,
        operation_count: 1, operations };
      receipts.set(operation_id, { body: JSON.stringify(payload), receipt });
      return out(receipt, 201);
    }
    return out({}, 404);
  }
  return Object.assign(state, { respond });
}

export async function mockGis(page) {
  const fixture = gisFixture();
  await page.route('**/api/v1/**', async route => {
    if (fixture.offline) return route.abort('internetdisconnected');
    const req = route.request();
    const { status, json } = fixture.respond(req.url(), req.method(), req.headers(), req.postDataJSON());
    await route.fulfill(status === 204 ? { status } : { status, json });
  });
  return fixture;
}
