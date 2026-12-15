import { isPosition, project, unproject, type Shape, type XY } from './mapGeometry';

type Ref = {layerId: string; featureId: string};
type Hit = {position: XY; kind: 'vertex' | 'edge';segment?:[XY,XY]};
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
  mode:'both'|'vertex'|'edge';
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
      const t=((tx-ax)*vx+(ty-ay)*vy)/(vx*vx+vy*vy);
      // Endpoints are handled by the vertex index.
      if(!(t>0&&t<1))return;
      px+=t*vx;py+=t*vy;
    }
    const squared=(px-tx)**2+(py-ty)**2;
    if(!Number.isFinite(squared)||squared>tolerance*tolerance||squared>best||(squared===best&&node.order>=order))return;
    best = squared;
    order = node.order;
    // Preserve exact source coordinates at shared vertices. No altitude is copied.
    hit = b ? {kind:'edge', position:pixels?pixels.ground([px,py]):unproject([px, py]),segment:[[a.lon,a.lat],[b.lon,b.lat]]} : {kind:'vertex', position:[a.lon, a.lat]};
  }
  visit(root);
  return hit;
}

// Build once per visible geometry set. Rotation, zoom and pan need no rebuild.
export function buildSnapIndex(entries: Array<{ref: Ref; shape: Shape}>) {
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
  const vertices = pack(points), segments = pack(edges);
  return (position: XY, toleranceMetres: number, exclude?: Ref, filter?:Filter): Hit | null => {
    if (!isPosition(position) || !Number.isFinite(toleranceMetres) || toleranceMetres < 0) return null;
    const [x, y] = project(position);
    return (filter?.mode==='edge'?null:nearest(vertices,x,y,toleranceMetres,exclude,filter))??
      (filter?.mode==='vertex'?null:nearest(segments,x,y,toleranceMetres,exclude,filter));
  };
}
