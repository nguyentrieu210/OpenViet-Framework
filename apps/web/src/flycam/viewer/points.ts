// WebGL2 point renderer for the 3D model pane: one static buffer (float32 xyz then uint8 rgb),
// one depth-tested draw for the points and one for the camera centres. No sorting in JS.
export type Orbit = { yaw: number; pitch: number; zoom: number };
export const HOME: Orbit = { yaw: 0, pitch: -0.42, zoom: 1.28 };

/**
 * Column-major matrix of the orthographic orbit the 2D view always used: screen x = a·x − b·y,
 * screen y = (b·x + a·y)·c − z·d, depth = (b·x + a·y)·d + z·c, nearer points win the depth test.
 */
export function orbitMatrix({ yaw, pitch, zoom }: Orbit, width: number, height: number, radius: number) {
  const s = (Math.min(width, height) * zoom * 0.45) / radius,
    sx = s / (width / 2),
    sy = s / (height / 2),
    r = radius * 1.01;
  const [a, b, c, d] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  return new Float32Array([a * sx, b * c * sy, -b * d / r, 0, -b * sx, a * c * sy, -a * d / r, 0, 0, -d * sy, -c / r, 0, 0, 0, 0, 1]);
}
/** Pixel position of a point under orbitMatrix. */
export function toScreen(m: Float32Array, p: ArrayLike<number>, width: number, height: number) {
  return [((m[0] * p[0] + m[4] * p[1] + m[8] * p[2]) + 1) * width / 2, (1 - (m[1] * p[0] + m[5] * p[1] + m[9] * p[2])) * height / 2];
}

/** Points per frame from the GPU time of the last frame: shrink above 40 ms, grow under 24 ms. */
export function adapt(budget: number, gpuMs: number, total: number) {
  if (gpuMs > 40) return Math.max(Math.min(total, 20000), Math.round(budget * 0.7));
  if (gpuMs < 24) return Math.min(Math.max(total, 1), Math.round(budget * 1.3));
  return budget;
}

const VERTEX = `#version 300 es
layout(location=0) in vec3 p;
layout(location=1) in vec3 c;
uniform mat4 m;
uniform float s;
out vec3 v;
void main() { gl_Position = m * vec4(p, 1.0); gl_PointSize = s; v = c; }`;
const FRAGMENT = `#version 300 es
precision mediump float;
in vec3 v;
out vec4 o;
void main() { o = vec4(v, 1.0); }`;

/** Build program and buffers; call again after webglcontextrestored. Throws if shaders fail. */
export function pointRenderer(gl: WebGL2RenderingContext, pos: Float32Array, rgb: Uint8Array, cams: Float32Array) {
  const program = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost())
    throw Error('Không dựng được bộ vẽ WebGL2: ' + gl.getProgramInfoLog(program));
  const buffers: WebGLBuffer[] = [];
  const vao = (p: Float32Array, c?: Uint8Array) => {
    const v = gl.createVertexArray();
    gl.bindVertexArray(v);
    const b = gl.createBuffer()!;
    buffers.push(b);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, p.byteLength + (c?.byteLength ?? 0), gl.STATIC_DRAW);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, p);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    if (c) {
      gl.bufferSubData(gl.ARRAY_BUFFER, p.byteLength, c);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, p.byteLength);
    }
    return v;
  };
  const points = vao(pos, rgb),
    cameras = vao(cams);
  gl.bindVertexArray(null);
  const m = gl.getUniformLocation(program, 'm'),
    size = gl.getUniformLocation(program, 's');
  return {
    /**
     * Draw points [from, from + count) (the order is shuffled, so any range is an even sample).
     * from = 0 clears and draws the cameras; later ranges add to the preserved buffer.
     */
    draw(matrix: Float32Array, from: number, count: number, pointSize: number, camera: number[]) {
      const c = gl.canvas;
      gl.viewport(0, 0, c.width, c.height);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(program);
      gl.uniformMatrix4fv(m, false, matrix);
      if (!from) {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform1f(size, 8);
        gl.bindVertexArray(cameras);
        gl.vertexAttrib3f(1, camera[0], camera[1], camera[2]);
        gl.drawArrays(gl.POINTS, 0, cams.length / 3);
      }
      gl.uniform1f(size, pointSize);
      gl.bindVertexArray(points);
      gl.drawArrays(gl.POINTS, from, Math.max(0, Math.min(count, pos.length / 3 - from)));
      gl.bindVertexArray(null);
    },
    dispose() {
      for (const b of buffers) gl.deleteBuffer(b);
      gl.deleteVertexArray(points);
      gl.deleteVertexArray(cameras);
      gl.deleteProgram(program);
    },
  };
}
