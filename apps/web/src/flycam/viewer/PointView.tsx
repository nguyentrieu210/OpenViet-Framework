import { useEffect, useRef, useState } from 'react';
import type { Result, Run } from '../results';
import { HOME, adapt, orbitMatrix, pointRenderer, toScreen, type Orbit } from './points';
import { pointBudget } from './ply';
import type { CloudReply, CloudRequest } from './cloud.worker';

const FLAT_MAX = 14000;
const KEYS: Record<string, [number, number, number]> = {
  ArrowLeft: [-0.1, 0, 1],
  ArrowRight: [0.1, 0, 1],
  ArrowUp: [0, -0.1, 1],
  ArrowDown: [0, 0.1, 1],
  '+': [0, 0, 1.2],
  '=': [0, 0, 1.2],
  '-': [0, 0, 1 / 1.2],
};
const HINT = 'Kéo hoặc phím mũi tên để xoay · Cuộn hoặc + − để thu phóng · Nhấp đúp để đặt lại · Ô màu là tâm chụp có số ảnh';
const vi = (n: number) => n.toLocaleString('vi-VN');
const cameraColour = (el: Element) => getComputedStyle(el).getPropertyValue('--fly-camera').trim() || 'orange';

/** 3D model pane: report sample at once, then the whole binary cloud.ply from a worker, in WebGL2. */
export function PointView({ run }: { run: Run }) {
  const r = run.report,
    // SPEC 118 T044: the view follows what it reads, not the Run, so letting the Ortho go does not reload cloud.ply.
    file = r.files['cloud.ply'] ? run.files.get('cloud.ply') : undefined;
  const root = useRef<HTMLDivElement>(null),
    glCanvas = useRef<HTMLCanvasElement>(null),
    labelLayer = useRef<SVGSVGElement>(null);
  const [status, setStatus] = useState(''),
    [flat, setFlat] = useState('');
  useEffect(() => {
    if (flat) return;
    // Camera numbers live in an SVG layer, so the pane keeps a single canvas.
    const canvas = glCanvas.current!,
      layer = labelLayer.current!,
      // Detached 2D context that turns any CSS colour into #rrggbb for the camera points.
      probe = document.createElement('canvas').getContext('2d')!;
    // The preserved buffer lets a still view add points frame by frame.
    const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
    if (!gl) {
      setFlat(`Trình duyệt không có WebGL2 nên chỉ xem tối đa ${vi(FLAT_MAX)} điểm mẫu bằng Canvas 2D.`);
      return;
    }
    // Float64 centre of the preview so float32 offsets keep millimetres in UTM.
    const all = [...r.points, ...r.cameras.map((c) => c.center)];
    let origin = all.length ? [0, 1, 2].map((k) => all.reduce((s, v) => s + v[k], 0) / all.length) : undefined;
    const rel = (v: number[], out: Float32Array | Uint8Array, i: number, from = 0) => {
      for (let k = 0; k < 3; k++) out[3 * i + k] = v[from + k] - (from ? 0 : origin![k]);
    };
    let n = r.points.length,
      pos = new Float32Array(3 * n),
      rgb = new Uint8Array(3 * n);
    r.points.forEach((p, i) => (rel(p, pos, i), rel(p, rgb, i, 3)));
    const cams = new Float32Array(3 * r.cameras.length);
    r.cameras.forEach((c, i) => rel(c.center, cams, i));
    let radius = 0.001;
    for (const a of [pos, cams]) for (let i = 0; i < a.length; i += 3) radius = Math.max(radius, Math.hypot(a[i], a[i + 1], a[i + 2]));
    let renderer = pointRenderer(gl, pos, rgb, cams);
    let view: Orbit = { ...HOME },
      budget = Math.min(n, 100000),
      frame = 0,
      drawn = 0,
      dirty = true,
      matrix = new Float32Array(16),
      fence: WebGLSync | null = null,
      fenced = 0,
      loading = false,
      lost = false,
      colour = [1, 0.6, 0],
      css = '',
      labelled = false,
      labelTimer = 0;
    setStatus(n ? `Hiển thị ${vi(n)} điểm mẫu` : '');
    const busy = () => root.current?.toggleAttribute('data-busy', loading || drawn < n);

    // Each frame draws one budget of points and waits for the GPU fence before the next, so input
    // never queues behind GPU work; a still view keeps adding points until the whole cloud is drawn.
    const paint = () => {
      frame = 0;
      const now = performance.now();
      if (fence) {
        if (gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED && now - fenced < 2000) return request();
        gl.deleteSync(fence);
        fence = null;
        budget = adapt(budget, now - fenced, n);
      }
      const w = Math.round(canvas.clientWidth * devicePixelRatio),
        h = Math.round(canvas.clientHeight * devicePixelRatio);
      if (canvas.width !== w || canvas.height !== h) {
        [canvas.width, canvas.height] = [w, h];
        dirty = true;
      }
      if (dirty) {
        const value = cameraColour(canvas);
        if (value !== css) {
          probe.fillStyle = css = value;
          layer.setAttribute('fill', css);
          const hex = /^#([0-9a-f]{6})$/i.exec(String(probe.fillStyle))?.[1];
          if (hex) colour = [0, 2, 4].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255);
        }
        matrix = orbitMatrix(view, w, h, radius);
        // Labels go on the first move and come back once the view rests, so moving costs no text layout.
        clearTimeout(labelTimer);
        if (labelled) layer.replaceChildren();
        labelled = false;
        [drawn, dirty] = [0, false];
      } else if (drawn >= n) return busy();
      const count = Math.min(budget, n - drawn);
      renderer.draw(matrix, drawn, count, 2.5 * devicePixelRatio, colour);
      drawn += count;
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      fenced = now;
      gl.flush();
      busy();
      if (drawn < n) return request();
      const m = matrix;
      labelTimer = window.setTimeout(() => {
        labelled = true;
        layer.replaceChildren(
          ...r.cameras.map((c, i) => {
            const [x, y] = toScreen(m, cams.subarray(3 * i, 3 * i + 3), w, h),
              t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            t.setAttribute('x', String(x / devicePixelRatio + 6));
            t.setAttribute('y', String(y / devicePixelRatio - 4));
            t.textContent = String(c.index + 1);
            return t;
          }),
        );
      }, 150);
    };
    function request() {
      if (!frame && !lost) frame = requestAnimationFrame(paint);
    }
    const input = () => {
      dirty = true;
      request();
    };
    const turn = (yaw: number, pitch: number, zoom: number) => {
      view = { yaw: view.yaw + yaw, pitch: view.pitch + pitch, zoom: Math.min(40, Math.max(0.1, view.zoom * zoom)) };
      input();
    };
    const listeners: [EventTarget, string, (e: never) => void, AddEventListenerOptions?][] = [
      [canvas, 'pointerdown', (e: PointerEvent) => canvas.setPointerCapture(e.pointerId)],
      [canvas, 'pointermove', (e: PointerEvent) => canvas.hasPointerCapture(e.pointerId) && turn(e.movementX * 0.01, e.movementY * 0.01, 1)],
      [canvas, 'wheel', (e: WheelEvent) => (e.preventDefault(), turn(0, 0, Math.exp(-e.deltaY * 0.001))), { passive: false }],
      [canvas, 'dblclick', () => ((view = { ...HOME }), input())],
      [
        canvas,
        'keydown',
        (e: KeyboardEvent) => {
          const k = KEYS[e.key];
          if (k) e.preventDefault(), turn(...k);
        },
      ],
      [
        canvas,
        'webglcontextlost',
        (e: Event) => {
          e.preventDefault();
          lost = true;
          cancelAnimationFrame(frame);
          [frame, fence] = [0, null];
        },
      ],
      [
        canvas,
        'webglcontextrestored',
        () => {
          lost = false;
          renderer = pointRenderer(gl, pos, rgb, cams);
          input();
        },
      ],
    ];
    for (const [t, type, f, o] of listeners) t.addEventListener(type, f as EventListener, o);
    const resize = new ResizeObserver(request);
    resize.observe(canvas);
    const theme = new MutationObserver(input);
    const host = canvas.closest('[data-theme]');
    if (host) theme.observe(host, { attributeFilter: ['data-theme'] });
    request();

    let worker: Worker | undefined;
    if (file) {
      loading = true;
      busy();
      worker = new Worker(new URL('./cloud.worker.ts', import.meta.url), { type: 'module' });
      const reply = (data: CloudReply) => {
        if (data.type === 'progress') return setStatus(`Đang nạp cloud.ply ${Math.floor((100 * data.done) / data.count)}%`);
        worker?.terminate();
        loading = false;
        if (data.type === 'error')
          return void busy(), setStatus((n ? `Hiển thị ${vi(n)} điểm mẫu` : 'Không có điểm mẫu') + ` · cloud.ply không đọc được: ${data.message}`);
        if (data.type !== 'cloud') return;
        if (!origin) radius = Math.max(radius, data.radius);
        origin = data.origin;
        [pos, rgb, n, drawn] = [data.pos, data.rgb, data.kept, 0];
        renderer.dispose();
        renderer = pointRenderer(gl, pos, rgb, cams);
        budget = Math.min(n, Math.max(budget, 100000));
        setStatus(`Hiển thị ${vi(data.kept)} / ${vi(data.count)} điểm`);
        busy();
        input();
      };
      worker.onmessage = (e: MessageEvent<CloudReply>) => reply(e.data);
      // A worker that cannot start (module script blocked, CSP) only fires an error event.
      worker.onerror = (e) => reply({ type: 'error', message: e.message || 'không chạy được luồng nền' });
      worker.postMessage({
        type: 'load',
        file,
        origin,
        budget: pointBudget((navigator as { deviceMemory?: number }).deviceMemory),
      } satisfies CloudRequest);
    }
    return () => {
      worker?.terminate();
      cancelAnimationFrame(frame);
      clearTimeout(labelTimer);
      if (fence) gl.deleteSync(fence);
      resize.disconnect();
      theme.disconnect();
      for (const [t, type, f] of listeners) t.removeEventListener(type, f as EventListener);
      renderer.dispose();
    };
  }, [r.points, r.cameras, file, flat]);
  return (
    <div className="fly-view" ref={root}>
      {flat ? (
        <Flat r={r} />
      ) : (
        <div style={{ position: 'relative', display: 'flex', flex: 1, minHeight: 0 }}>
          <canvas ref={glCanvas} tabIndex={0} role="img" aria-label="Mô hình điểm và camera" />
          <svg
            ref={labelLayer}
            aria-hidden
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', font: '12px sans-serif', overflow: 'hidden' }}
          />
        </div>
      )}
      <small className="fly-hint" role="status">
        {HINT}
        {(flat || status) && ' · ' + (flat || status)}
      </small>
    </div>
  );
}

/** Canvas 2D fallback without WebGL2: the earlier depth-sorted view on an even sample. */
function Flat({ r }: { r: Result }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current!,
      ctx = el.getContext('2d')!;
    const step = Math.ceil(r.points.length / FLAT_MAX);
    const points = r.points.filter((_, i) => i % step === 0);
    const data = [...points, ...r.cameras.map((v) => v.center)];
    const center = [0, 1, 2].map((k) => data.reduce((s, v) => s + v[k], 0) / Math.max(1, data.length));
    const local = data.map((p) => p.map((v, i) => (i < 3 ? v - center[i] : v)));
    const radius = local.reduce((a, p) => Math.max(a, Math.hypot(p[0], p[1], p[2])), 0.001);
    let { yaw, pitch, zoom } = HOME,
      frame = 0;
    function draw() {
      frame = 0;
      const w = Math.round(el.clientWidth * devicePixelRatio),
        h = Math.round(el.clientHeight * devicePixelRatio);
      if (el.width !== w || el.height !== h) [el.width, el.height] = [w, h];
      const scale = (Math.min(w, h) * zoom * 0.45) / radius;
      const [a, b, c, d] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
      const projected = local.map(([x, y, z, ...rgb], i) => ({
        x: w / 2 + (a * x - b * y) * scale,
        y: h / 2 - ((b * x + a * y) * c - z * d) * scale,
        depth: (b * x + a * y) * d + z * c,
        rgb,
        i,
      }));
      const camera = cameraColour(el);
      ctx.clearRect(0, 0, w, h);
      for (const p of projected.sort((a, b) => a.depth - b.depth)) {
        ctx.fillStyle = 'rgb(' + p.rgb.join(',') + ')';
        if (p.i < points.length) ctx.fillRect(p.x, p.y, 2.5 * devicePixelRatio, 2.5 * devicePixelRatio);
      }
      ctx.fillStyle = camera;
      ctx.font = 12 * devicePixelRatio + 'px sans-serif';
      for (const p of projected)
        if (p.i >= points.length) {
          ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
          ctx.fillText(String(1 + r.cameras[p.i - points.length].index), p.x + 6, p.y - 4);
        }
    }
    const request = () => (frame ||= requestAnimationFrame(draw));
    el.onpointerdown = (e) => el.setPointerCapture(e.pointerId);
    el.onpointermove = (e) => {
      if (!el.hasPointerCapture(e.pointerId)) return;
      yaw += e.movementX * 0.01;
      pitch += e.movementY * 0.01;
      request();
    };
    el.onwheel = (e) => {
      e.preventDefault();
      zoom = Math.min(40, Math.max(0.1, zoom * Math.exp(-e.deltaY * 0.001)));
      request();
    };
    el.ondblclick = () => {
      ({ yaw, pitch, zoom } = HOME);
      request();
    };
    el.onkeydown = (e) => {
      const k = KEYS[e.key];
      if (!k) return;
      e.preventDefault();
      yaw += k[0];
      pitch += k[1];
      zoom = Math.min(40, Math.max(0.1, zoom * k[2]));
      request();
    };
    const obs = new ResizeObserver(request);
    obs.observe(el);
    const theme = new MutationObserver(request);
    const host = el.closest('[data-theme]');
    if (host) theme.observe(host, { attributeFilter: ['data-theme'] });
    return () => {
      cancelAnimationFrame(frame);
      obs.disconnect();
      theme.disconnect();
    };
  }, [r.points, r.cameras]);
  return <canvas aria-label="Mô hình điểm và camera" tabIndex={0} ref={canvas} />;
}
