// Bench-only prototype of the proposed renderer: one WebGL2 draw for all points from GPU
// buffers, depth test instead of a JS sort, cameras as a second draw. Same orbit maths as
// Results.tsx Scene so the two are compared on the same view.
export function glScene(canvas: HTMLCanvasElement, pos: Float32Array, rgb: Uint8Array, cams: Float32Array, finish: boolean) {
  const gl = canvas.getContext('webgl2', { antialias: false })!;
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, '#version 300 es\n' + src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(
    prog,
    shader(
      gl.VERTEX_SHADER,
      'layout(location=0) in vec3 p; layout(location=1) in vec3 c; uniform mat4 m; uniform float s; out vec3 v;' +
        'void main(){ gl_Position = m * vec4(p, 1.0); gl_PointSize = s; v = c; }',
    ),
  );
  gl.attachShader(
    prog,
    shader(gl.FRAGMENT_SHADER, 'precision mediump float; in vec3 v; out vec4 o; void main(){ o = vec4(v, 1.0); }'),
  );
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog) ?? 'link');
  gl.useProgram(prog);
  const vao = (data: Float32Array, colors?: Uint8Array) => {
    const v = gl.createVertexArray()!;
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    if (colors) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, 0);
    } else gl.vertexAttrib3f(1, 1, 0.82, 0.43);
    return v;
  };
  const points = vao(pos, rgb),
    cameras = vao(cams);
  let radius = 0.001;
  for (const a of [pos, cams]) for (let i = 0; i < a.length; i += 3) radius = Math.max(radius, Math.hypot(a[i], a[i + 1], a[i + 2]));
  const m = gl.getUniformLocation(prog, 'm'),
    size = gl.getUniformLocation(prog, 's');
  const pixel = new Uint8Array(4);
  let yaw = 0,
    pitch = -0.42,
    zoom = 1.28;
  function draw() {
    const w = Math.round(canvas.clientWidth * devicePixelRatio),
      h = Math.round(canvas.clientHeight * devicePixelRatio);
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const s = (Math.min(w, h) * zoom * 0.45) / radius,
      sx = s / (w / 2),
      sy = s / (h / 2),
      R = radius * 1.01;
    const [a, b, c, d] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    gl.uniformMatrix4fv(m, false, [a * sx, b * c * sy, -b * d / R, 0, -b * sx, a * c * sy, -a * d / R, 0, 0, -d * sy, -c / R, 0, 0, 0, 0, 1]);
    gl.uniform1f(size, 2.5 * devicePixelRatio);
    gl.bindVertexArray(points);
    gl.drawArrays(gl.POINTS, 0, pos.length / 3);
    gl.uniform1f(size, 8);
    gl.bindVertexArray(cameras);
    gl.drawArrays(gl.POINTS, 0, cams.length / 3);
    // Bench only: wait for the software rasteriser so the handler time is the real render cost.
    if (finish) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  }
  canvas.onpointerdown = (e) => canvas.setPointerCapture(e.pointerId);
  canvas.onpointermove = (e) => {
    if (canvas.hasPointerCapture(e.pointerId)) {
      yaw += e.movementX * 0.01;
      pitch += e.movementY * 0.01;
      draw();
    }
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom = Math.min(40, Math.max(0.1, zoom * Math.exp(-e.deltaY * 0.001)));
    draw();
  };
  draw();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
}
