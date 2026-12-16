import { fast, isPosition, project, unproject, type Shape, type XY } from './mapGeometry';

type Ref = {layerId: string; featureId: string};
type Hit = {position: XY; kind: 'vertex' | 'edge' | 'midpoint' | 'intersection' | 'perpendicular';segment?:[XY,XY]};
type Vertex = {x: number; y: number; lon: number; lat: number};
type Bounds = {left: number; right: number; bottom: number; top: number};
type Item = Bounds & {ref: Ref; a: Vertex; b?: Vertex; order: number};
type Branch = Bounds & {children: Node[]; ref?: Ref};
type Node = Item | Branch;

const fanout = 16;

// Sort-tile-recursive packing. Each segment occupies a single leaf, even across
// the full viewport. Keep vertices separate so a vertex hit skips all edge work.
function pack(nodes: Node[]): Node | undefined {
  while (nodes.length > 1) {
    const parents: Branch[] = [];
    const width = fanout * Math.ceil(Math.sqrt(nodes.length / fanout));
    nodes.sort((a, b) => (a.left + a.right) - (b.left + b.right));
    for (let i = 0; i < nodes.length; i += width) {
      const strip = nodes.slice(i, i + width);
      strip.sort((a, b) => (a.bottom + a.top) - (b.bottom + b.top));
      for (let j = 0; j < strip.length; j += fanout) {
        const children = strip.slice(j, j + fanout);
        let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
        let ref = children[0].ref;
        for (const child of children) {
          left = Math.min(left, child.left);
          right = Math.max(right, child.right);
          bottom = Math.min(bottom, child.bottom);
          top = Math.max(top, child.top);
          if (ref !== child.ref) ref = undefined;
        }
        parents.push({children, ref, left, right, bottom, top});
      }
    }
    nodes = parents;
  }
  return nodes[0];
}

type Filter={
  mode:'both'|'smart'|Hit['kind'];
  origin?:XY;draft?:{vertices?:Node;segments?:Node};
  tolerance:(layer:string)=>number;
  pixels?:{screen:(point:XY)=>XY;ground:(pixel:XY)=>XY;cursor:XY};
};
function nearest(root:Node|undefined,x:number,y:number,limit:number,exclude?:Ref,filter?:Filter):Hit|null {
  if (!root) return null;
  const search=limit*limit;
  let best=filter?.pixels?Infinity:search,order=Infinity;
  let hit: Hit | null = null;
  function visit(node: Node) {
    if (exclude && node.ref?.layerId === exclude.layerId && node.ref.featureId === exclude.featureId) return;
    const dx = Math.max(node.left - x, x - node.right, 0);
    const dy = Math.max(node.bottom - y, y - node.top, 0);
    if (dx * dx + dy * dy > (filter?.pixels?search:best)) return;
    if ('children' in node) {
      for (const child of node.children) visit(child);
      return;
    }
    const {a, b} = node;
    const tolerance=filter?.tolerance(node.ref.layerId)??limit;
    if(!Number.isFinite(tolerance)||tolerance<0||(filter&&tolerance===0))return;
    const pixels=filter?.pixels;
    const [tx,ty]=pixels?.cursor??[x,y];
    const [ax,ay]=pixels?pixels.screen([a.lon,a.lat]):[a.x,a.y];
    let px=ax,py=ay;
    if (b) {
      const [bx,by]=pixels?pixels.screen([b.lon,b.lat]):[b.x,b.y];
      const vx=bx-ax,vy=by-ay;
      const t=(fast?fast.t(tx,ty,ax,ay,vx,vy):((tx-ax)*vx+(ty-ay)*vy)/(vx*vx+vy*vy));
      // Endpoints are handled by the vertex index.
      if(!(t>0&&t<1))return;
      px+=t*vx;py+=t*vy;
    }
    const squared=(fast?fast.sq(px,py,tx,ty):(px-tx)**2+(py-ty)**2);
    if(!Number.isFinite(squared)||squared>tolerance*tolerance||squared>best||(squared===best&&node.order>=order))return;
    best = squared;
    order = node.order;
    // Preserve exact source coordinates at shared vertices. No altitude is copied.
    hit = b ? {kind:'edge', position:pixels?pixels.ground([px,py]):unproject([px, py]),segment:[[a.lon,a.lat],[b.lon,b.lat]]} : {kind:'vertex', position:[a.lon, a.lat]};
  }
  visit(root);
  return hit;
}

// Query an inflated ground envelope through the same packed tree. Distances
// are finally checked in the user's units, including both sides of a crossing.
function special(roots:(Node|undefined)[],cursor:XY,limit:number,exclude:Ref|undefined,filter:Filter,vertex:Hit|null){
  const mode=filter.mode,smart=mode==='smart';
  const [x,y]=project(cursor),[cx,cy]=filter.pixels?.cursor??[x,y];
  const distance=(p:XY)=>{
    const [u,v]=filter.pixels?filter.pixels.screen(p):project(p);
    return (fast?fast.sq(u,v,cx,cy):(u-cx)**2+(v-cy)**2);
  };
  let best=vertex?distance(vertex.position):Infinity;
  const result:{hit:Hit|null}={hit:vertex};
  const local:{a:XY;b:XY;radius:number;range:number}[]=[];
  function candidate(kind:Hit['kind'],position:XY,radius:number){
    if(!isPosition(position))return;
    const d=distance(position);
    if(d<=radius*radius&&d+1e-9<best){best=d;result.hit={kind,position}}
  }
  function visit(node:Node){
    if(exclude&&node.ref?.layerId===exclude.layerId&&node.ref.featureId===exclude.featureId)return;
    if(node.left>x+limit||node.right<x-limit||node.bottom>y+limit||node.top<y-limit)return;
    if('children' in node){node.children.forEach(visit);return}
    if(!node.b)return;
    const radius=filter.tolerance(node.ref.layerId);
    if(!(radius>0&&Number.isFinite(radius)))return;
    const a:XY=[node.a.lon,node.a.lat],b:XY=[node.b.lon,node.b.lat];
    if(smart||mode==='midpoint')candidate('midpoint',(fast?[fast.mid(a[0],b[0]),fast.mid(a[1],b[1])]:[(a[0]+b[0])/2,(a[1]+b[1])/2]),radius);
    if(filter.origin&&(smart||mode==='perpendicular')){
      const [ox,oy]=project(filter.origin);
      const dx=node.b.x-node.a.x,dy=node.b.y-node.a.y;
      const t=(fast?fast.t(ox,oy,node.a.x,node.a.y,dx,dy):((ox-node.a.x)*dx+(oy-node.a.y)*dy)/(dx*dx+dy*dy));
      const px=node.a.x+t*dx,py=node.a.y+t*dy;
      if(t>=0&&t<=1&&Math.hypot(px-ox,py-oy)>1e-6)candidate('perpendicular',unproject([px,py]),radius);
    }
    if(smart||mode==='intersection'){
      const [ax,ay]=filter.pixels?filter.pixels.screen(a):[node.a.x,node.a.y];
      const [bx,by]=filter.pixels?filter.pixels.screen(b):[node.b.x,node.b.y];
      const dx=bx-ax,dy=by-ay;
      const t=Math.max(0,Math.min(1,(fast?fast.t(cx,cy,ax,ay,dx,dy):((cx-ax)*dx+(cy-ay)*dy)/(dx*dx+dy*dy))));
      const range=(ax+t*dx-cx)**2+(ay+t*dy-cy)**2;
      if(range<=radius*radius)local.push({a,b,radius,range});
    }
  }
  for(const root of roots)if(root)visit(root);
  local.sort((a,b)=>a.range-b.range);
  const count=Math.min(128,local.length);
  for(let i=0;i<count;i++){
    const first=local[i], [ax,ay]=first.a,dx=first.b[0]-ax,dy=first.b[1]-ay;
    for(let j=i+1;j<count;j++){
      const other=local[j],[bx,by]=other.a,ex=other.b[0]-bx,ey=other.b[1]-by;
      const denominator=dx*ey-dy*ex;
      if(Math.abs(denominator)<1e-16)continue;
      const t=(fast?fast.ratio(bx-ax,by-ay,ex,ey,denominator):((bx-ax)*ey-(by-ay)*ex)/denominator);
      const u=(fast?fast.ratio(bx-ax,by-ay,dx,dy,denominator):((bx-ax)*dy-(by-ay)*dx)/denominator);
      if(t<0||t>1||u<0||u>1)continue;
      if(Math.min(t,1-t)<1e-9&&Math.min(u,1-u)<1e-9)continue;
      candidate('intersection',[ax+t*dx,ay+t*dy],Math.min(first.radius,other.radius));
    }
  }
  return result.hit;
}

// Build once per visible geometry set. Rotation, zoom and pan need no rebuild.
function index(entries: Array<{ref: Ref; shape: Shape}>) {
  const points: Item[] = [], edges: Item[] = [];
  for (const {ref, shape} of entries) {
    function vertex(p: XY) {
      if (!isPosition(p)) return;
      const [x, y] = project(p);
      const a = {x, y, lon:p[0], lat:p[1]};
      points.push({a, ref, order:points.length, left:x, right:x, bottom:y, top:y});
      return a;
    }
    function path(line: XY[]) {
      let a: Vertex | undefined;
      for (const p of line) {
        const b = vertex(p);
        if (a && b && (a.x !== b.x || a.y !== b.y)) {
          edges.push({a, b, ref, order:edges.length,
            left:Math.min(a.x,b.x), right:Math.max(a.x,b.x),
            bottom:Math.min(a.y,b.y), top:Math.max(a.y,b.y)});
        }
        a = b;
      }
    }
    shape.points.forEach(vertex);
    shape.lines.forEach(path);
    for (const rings of shape.polygons) rings.forEach(path);
  }
  return {vertices:pack(points),segments:pack(edges)};
}

export function draftIndex(vertices:XY[],layerId:string,skip:number,dragging:boolean,ids?:Uint32Array){
  if(ids){
    const ref={layerId,featureId:'$sketch'};
    const points:XY[]=[],lines:XY[][]=[];
    for(const id of ids){
      const i=id>>>1;
      if(id%2===0){if(i!==skip)points.push(vertices[i])}
      else if(!dragging||i!==skip&&i+1!==skip)lines.push([vertices[i],vertices[i+1]]);
    }
    return {vertices:index([{ref,shape:{points,lines:[],polygons:[]}}]).vertices,
      segments:index([{ref,shape:{points:[],lines,polygons:[]}}]).segments}
  }
  const lines:XY[][]=[];
  if(dragging){
    lines.push(vertices.slice(0,skip),vertices.slice(skip+1));
  }else lines.push(vertices);
  const trees=index([{ref:{layerId,featureId:'$sketch'},shape:{points:[],lines,polygons:[]}}]);
  if(!dragging&&vertices[skip]){
    const other=vertices.filter((p,i)=>i!==skip);
    trees.vertices=index([{ref:{layerId,featureId:'$sketch'},shape:{lines:[],points:other,polygons:[]}}]).vertices;
  }
  return trees;
}
export function buildSnapIndex(entries:Array<{ref:Ref;shape:Shape}>){
  const {vertices,segments}=index(entries);
  return (position: XY, toleranceMetres: number, exclude?: Ref, filter?:Filter): Hit | null => {
    if (!isPosition(position) || !Number.isFinite(toleranceMetres) || toleranceMetres < 0) return null;
    const [x, y] = project(position);
    const draft=filter?.draft;
    const closest=(one:Node|undefined,two?:Node)=>{
      const a=nearest(one,x,y,toleranceMetres,exclude,filter);
      const b=nearest(two,x,y,toleranceMetres,exclude,filter);
      if(!a||!b)return a??b;
      const d=(p:XY)=>{
        const [u,v]=filter?.pixels?filter.pixels.screen(p):project(p);
        const [cx,cy]=filter?.pixels?.cursor??[x,y];
        return (fast?fast.sq(u,v,cx,cy):(u-cx)**2+(v-cy)**2);
      };
      return d(a.position)<=d(b.position)?a:b;
    };
    const mode=filter?.mode??'both';
    const vertex=mode==='both'||mode==='vertex'||mode==='smart'?closest(vertices,draft?.vertices):null;
    if(mode==='vertex')return vertex;
    if(mode==='both'&&vertex)return vertex;
    if(filter&&mode!=='edge'&&mode!=='both'){
      const hit=special([segments,draft?.segments],position,toleranceMetres,exclude,filter,vertex);
      if(hit||mode!=='smart')return hit;
    }
    return closest(segments,draft?.segments);
  };
}
