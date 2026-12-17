import { useEffect, useRef, useState } from 'react';
import { parseScene } from './glb';

type Props = {
  glb: ArrayBuffer;
  epsg: number;
  /** Longitude, latitude (degrees) and height of the ENU origin. */
  anchor: [number, number, number];
};
type Orbit = { yaw: number; pitch: number; zoom: number };
type Mat = number[];
// Column-major 4x4 helpers.
const mul = (a: Mat, b: Mat) =>
  Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)] * b[(i & ~3) + k], 0));
function perspective(fovy: number, aspect: number, near: number, far: number): Mat {
  const f = 1 / Math.tan(fovy / 2);
  const depth = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * depth, -1, 0, 0, 2 * far * near * depth, 0];
}
function lookAt(eye: number[], at: number[], up: number[]): Mat {
  const norm = (v: number[]) => v.map((x) => x / Math.hypot(...v));
  const cross = (a: number[], b: number[]) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = norm(eye.map((e, i) => e - at[i])),
    x = norm(cross(up, z)),
    y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
}
const VERTEX = `#version 300 es
in vec3 p;
in vec2 t;
uniform mat4 m;
out vec2 v;
void main() { v = t; gl_Position = m * vec4(p, 1.0); }`;
const FRAGMENT = `#version 300 es
precision mediump float;
in vec2 v;
uniform sampler2D s;
uniform vec4 c;
out vec4 o;
void main() { o = c.a > 0.0 ? c : texture(s, v); }`;
// glTF axes of the scene are east, up, -north; the ENU origin is the anchor.
const AXES: [string, number[], number[]][] = [
  ['Đông', [1, 0, 0], [0.86, 0.2, 0.2, 1]],
  ['Bắc', [0, 0, -1], [0.2, 0.65, 0.25, 1]],
  ['Lên', [0, 1, 0], [0.2, 0.4, 0.9, 1]],
];

/** Textured model view in WebGL2: drag or arrow keys to orbit, wheel or +/- to zoom. */
export function ModelView({ glb, epsg, anchor }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [orbit, setOrbit] = useState<Orbit>({ yaw: 0.6, pitch: 0.6, zoom: 1 });
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const current = useRef(orbit);
  const render = useRef<(() => void) | undefined>(undefined);
  const drag = useRef<[number, number] | undefined>(undefined);
  current.current = orbit;
  useEffect(() => {
    let closed = false,
      release = () => {};
    (async () => {
      const scene = parseScene(glb);
      const bitmap = await createImageBitmap(new Blob([scene.jpeg], { type: 'image/jpeg' }));
      const gl = canvas.current?.getContext('webgl2');
      if (closed || !gl) {
        bitmap.close();
        if (!closed) throw Error('Trình duyệt không hỗ trợ WebGL2.');
        return;
      }
      release = () => gl.getExtension('WEBGL_lose_context')?.loseContext();
      const program = gl.createProgram()!;
      for (const [type, source] of [
        [gl.VERTEX_SHADER, VERTEX],
        [gl.FRAGMENT_SHADER, FRAGMENT],
      ] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('Không dựng được bộ vẽ WebGL2.');
      const attribute = (name: string, data: Float32Array, size: number) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        const at = gl.getAttribLocation(program, name);
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
      };
      const mesh = gl.createVertexArray();
      gl.bindVertexArray(mesh);
      attribute('p', scene.positions, 3);
      attribute('t', scene.uvs, 2);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, scene.indices, gl.STATIC_DRAW);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      bitmap.close();
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const lo = [Infinity, Infinity, Infinity],
        hi = [-Infinity, -Infinity, -Infinity];
      scene.positions.forEach((x, i) => {
        lo[i % 3] = Math.min(lo[i % 3], x);
        hi[i % 3] = Math.max(hi[i % 3], x);
      });
      const center = lo.map((x, i) => (x + hi[i]) / 2),
        radius = Math.max(Math.hypot(...hi.map((x, i) => x - lo[i])) / 2, 1e-3);
      const axes = gl.createVertexArray();
      gl.bindVertexArray(axes);
      attribute('p', Float32Array.from(AXES.flatMap(([, d]) => [0, 0, 0, ...d.map((x) => x * radius * 0.6)])), 3);
      const matrix = gl.getUniformLocation(program, 'm'),
        color = gl.getUniformLocation(program, 'c');
      render.current = () => {
        const c = canvas.current!,
          { yaw, pitch, zoom } = current.current;
        c.width = Math.round(c.clientWidth * devicePixelRatio);
        c.height = Math.round(c.clientHeight * devicePixelRatio);
        gl.viewport(0, 0, c.width, c.height);
        gl.clearColor(0.93, 0.94, 0.95, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        const d = (radius * 2.5) / zoom;
        const eye = [
          center[0] + d * Math.cos(pitch) * Math.sin(yaw),
          center[1] + d * Math.sin(pitch),
          center[2] + d * Math.cos(pitch) * Math.cos(yaw),
        ];
        gl.useProgram(program);
        const projection = perspective(0.8, c.width / Math.max(c.height, 1), d / 100, d + radius * 4);
        gl.uniformMatrix4fv(matrix, false, mul(projection, lookAt(eye, center, [0, 1, 0])));
        gl.uniform4f(color, 0, 0, 0, 0);
        gl.bindVertexArray(mesh);
        gl.drawElements(gl.TRIANGLES, scene.indices.length, gl.UNSIGNED_INT, 0);
        gl.bindVertexArray(axes);
        AXES.forEach(([, , rgba], k) => {
          gl.uniform4fv(color, rgba);
          gl.drawArrays(gl.LINES, 2 * k, 2);
        });
      };
      render.current();
      setInfo(`${(scene.indices.length / 3).toLocaleString('vi-VN')} tam giác · vân ${scene.width}×${scene.height} px`);
    })().catch((e) => closed || setError(e instanceof Error ? e.message : String(e)));
    return () => {
      closed = true;
      render.current = undefined;
      release();
    };
  }, [glb]);
  useEffect(() => render.current?.(), [orbit]);
  const turn = (yaw: number, pitch: number, zoom = 1) =>
    setOrbit((o) => ({
      yaw: o.yaw + yaw,
      pitch: Math.min(1.5, Math.max(-1.5, o.pitch + pitch)),
      zoom: Math.min(20, Math.max(0.2, o.zoom * zoom)),
    }));
  const keys: Record<string, [number, number, number?]> = {
    ArrowLeft: [-0.1, 0],
    ArrowRight: [0.1, 0],
    ArrowUp: [0, 0.1],
    ArrowDown: [0, -0.1],
    '+': [0, 0, 1.2],
    '=': [0, 0, 1.2],
    '-': [0, 0, 1 / 1.2],
  };
  const [lon, lat, height] = anchor;
  return (
    <figure className="fly-model">
      <canvas
        ref={canvas}
        tabIndex={0}
        role="img"
        aria-label={
          'Mô hình 3D có vân bề mặt. Kéo hoặc dùng phím mũi tên để xoay, cuộn chuột hoặc phím + và - để thu phóng.'
        }
        style={{ width: '100%', height: 420, touchAction: 'none' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = [e.clientX, e.clientY];
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const [x, y] = drag.current;
          drag.current = [e.clientX, e.clientY];
          turn(-(e.clientX - x) * 0.01, (e.clientY - y) * 0.01);
        }}
        onPointerUp={() => (drag.current = undefined)}
        onPointerCancel={() => (drag.current = undefined)}
        onWheel={(e) => turn(0, 0, Math.exp(-e.deltaY * 0.001))}
        onKeyDown={(e) => {
          const k = keys[e.key];
          if (!k) return;
          e.preventDefault();
          turn(k[0], k[1], k[2]);
        }}
      />
      <figcaption>
        {error ||
          `EPSG:${epsg} · gốc ENU ${lon.toFixed(7)}°, ${lat.toFixed(7)}°, ${height.toFixed(2)} m · trục ${AXES.map(
            ([name], k) => name + ' ' + ['đỏ', 'xanh lá', 'xanh dương'][k],
          ).join(', ')}${info ? ' · ' + info : ''}`}
      </figcaption>
    </figure>
  );
}
