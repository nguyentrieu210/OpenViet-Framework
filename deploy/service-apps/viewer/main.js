import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

const el = id => document.getElementById(id);
const host = el('view');
const scene = new T.Scene();
scene.background = new T.Color(0x0e1b29);
const camera = new T.PerspectiveCamera(40, 1, .001, 100);
camera.up.set(0, 0, 1);
const renderer = new T.WebGLRenderer({antialias: true});
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
host.append(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.minDistance = .02;
controls.maxDistance = 40;
const draw = () => renderer.render(scene, camera);
controls.addEventListener('change', draw);
const light = new T.DirectionalLight(0xfff2db, 2.4);
light.position.set(-3, -4, 7);
const sky = new T.HemisphereLight(0xe4faff, 0x7d9fc5, 1.5);
sky.position.set(0,0,1);
const grid = new T.GridHelper(5, 40, 0x496481, 0x20364a);
grid.rotation.x = Math.PI/2;
scene.add(light, sky, grid);
let model;
function fit(top = false) {
  controls.target.set(0,0,0);
  camera.position.set(...(top ? [0,-.0001,1] : [1,-1.35,.94]));
  camera.position.setLength(3.1 / Math.min(1, camera.aspect));
  controls.update();
  draw();
}
function resize() {
  if (!host.clientHeight || !host.clientWidth) return;
  renderer.setSize(host.clientWidth, host.clientHeight);
  camera.aspect = host.clientWidth / host.clientHeight;
  camera.updateProjectionMatrix();
  draw();
}
new ResizeObserver(resize).observe(host);
resize();
el('fit').onclick = () => fit();
el('top').onclick = () => fit(true);
el('wire').onclick = () => {
  const active = el('wire').getAttribute('aria-pressed') !== 'true';
  el('wire').setAttribute('aria-pressed', String(active));
  model.traverse(o => { if (o.isMesh) o.material.wireframe = active; });
  draw();
};
host.onkeydown = event => {
  const {key} = event;
  if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-'].includes(key)) return;
  event.preventDefault();
  const s = new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target).applyAxisAngle(new T.Vector3(1,0,0), -Math.PI/2));
  s.theta += key === 'ArrowLeft' ? .12 : key === 'ArrowRight' ? -.12 : 0;
  s.phi += key === 'ArrowUp' ? -.12 : key === 'ArrowDown' ? .12 : 0;
  s.radius *= key === '-' ? 1.15 : ['+','='].includes(key) ? 1/1.15 : 1;
  s.phi = T.MathUtils.clamp(s.phi, .001, Math.PI-.001);
  camera.position.setFromSpherical(s).applyAxisAngle(new T.Vector3(1,0,0), Math.PI/2).add(controls.target);
  controls.update();
};
function release(group) {
  group.traverse(o => {
    o.geometry?.dispose();
    if (o.material) [o.material].flat().forEach(m => m.dispose());
  });
}
function show(group, title) {
  let vertices = 0, faces = 0;
  group.traverse(o => {
    if (!o.geometry) return;
    const g = o.geometry;
    const pos = g.getAttribute('position');
    if (!pos || !pos.array.every(Number.isFinite)) throw Error();
    vertices += pos.count;
    if (!o.isMesh) return;
    faces += (g.index?.count ?? pos.count) / 3;
    if (!g.hasAttribute('normal')) g.computeVertexNormals();
    [o.material].flat().forEach(m => m.dispose());
    o.material = new T.MeshStandardMaterial({
      side: T.DoubleSide, roughness: .8, vertexColors: g.hasAttribute('color'),
      color: g.hasAttribute('color') ? 0xffffff : 0x71cfbe,
    });
  });
  const bounds = new T.Box3().setFromObject(group);
  const size = bounds.getSize(new T.Vector3()).length();
  if (!vertices || !Number.isFinite(size) || !size) throw Error();
  group.scale.setScalar(2 / size);
  group.position.copy(bounds.getCenter(new T.Vector3())).multiplyScalar(-2 / size);
  grid.position.z = -bounds.getSize(new T.Vector3()).z / size - .02;
  if (model) { scene.remove(model); release(model); }
  model = group;
  scene.add(group);
  el('title').textContent = title;
  el('info').textContent = vertices.toLocaleString('vi') + ' điểm · ' + faces.toLocaleString('vi') + ' tam giác';
  el('wire').disabled = !faces;
  el('wire').setAttribute('aria-pressed', 'false');
  el('error').textContent = '';
  fit();
}
let latest = 0;
async function load(file) {
  if (!file) return;
  const request = ++latest;
  if (!file.size || file.size > 64*1024*1024) {
    el('error').textContent = 'Tệp rỗng hoặc lớn hơn 64 MiB.';
    return;
  }
  let object;
  try {
    const data = await file.arrayBuffer();
    if (request !== latest) return;
    const format = file.name.split('.').pop().toLowerCase();
    if (format === 'obj') object = new OBJLoader().parse(new TextDecoder().decode(data));
    else if (format === 'stl') object = new T.Mesh(new STLLoader().parse(data));
    else if (format === 'ply') {
      const g = new PLYLoader().parse(data);
      object = g.index ? new T.Mesh(g) : new T.Points(g, new T.PointsMaterial({
        size: 2, sizeAttenuation: false, vertexColors: g.hasAttribute('color'),
        color: g.hasAttribute('color') ? 0xffffff : 0x76e6d0,
      }));
    } else throw Error();
    show(object, file.name);
  } catch {
    if (object && object !== model) release(object);
    el('error').textContent = 'Không đọc được mô hình. Hãy kiểm tra dữ liệu PLY, STL hoặc OBJ.';
  }
}
el('open').onclick = () => el('file').click();
el('file').onchange = e => { load(e.target.files[0]); e.target.value = ''; };
host.ondragover = e => e.preventDefault();
host.ondrop = e => { e.preventDefault(); load(e.dataTransfer.files[0]); };

// A generated elevation surface, clearly separated from survey files.
const g = new T.PlaneGeometry(3, 2, 144, 96);
const p = g.attributes.position;
const colors = [];
for (let i = 0; i < p.count; i++) {
  const x = p.getX(i), y = p.getY(i);
  const z = .65*Math.exp(-3*((x+.42)**2 + (y-.18)**2)) +
    .48*Math.exp(-5*((x-.58)**2+(y+.22)**2)) + .026*Math.sin(10*x+4*y)*Math.cos(11*y);
  p.setZ(i,z);
  const color = new T.Color(0x126a76).lerp(new T.Color(0x74c38c), Math.min(1, 3*z))
    .lerp(new T.Color(0xffdfae), Math.max(0, (z-.28)*2.5));
  colors.push(...color.toArray());
}
g.setAttribute('color', new T.Float32BufferAttribute(colors,3));
g.computeVertexNormals();
show(new T.Mesh(g), 'Địa hình mẫu');
