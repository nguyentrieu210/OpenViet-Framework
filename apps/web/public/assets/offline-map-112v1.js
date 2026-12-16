"use strict";
const $ = (selector) => document.querySelector(selector),
  canvas = $("canvas"),
  statusLine = $("footer");
const colors = ["#53debd", "#ffbf6d", "#65bcff", "#fa8f9f", "#d7acff"];
const fail = (e) => {
  statusLine.textContent = String(e);
  $("h1").textContent = "Không mở được bản đồ trên thiết bị này.";
};
async function start() {
  const id = location.hash.slice(1);
  if (!/^map-[0-9-]+-[0-9a-f-]{36}$/.test(id))
    throw Error("Mở lại từ mục Biên tập và tệp.");
  const root = await (
    await navigator.storage.getDirectory()
  ).getDirectoryHandle("local-maps-v1");
  const folder = await root.getDirectoryHandle(id);
  const file = async (n) => (await folder.getFileHandle(n)).getFile();
  const { layers, bounds, blocks, name } = JSON.parse(
    await (await file("index")).text(),
  );
  const blob = await file("xy");
  $("h1").textContent = name;
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  const ctx = gl ? null : canvas.getContext("2d");
  let panX = 0,
    panY = 0,
    zoom = 1,
    generation = 0,
    bytes = 0;
  const memory = navigator.deviceMemory || 4,
    limit = (memory <= 2 ? 16 : memory <= 4 ? 48 : 96) * 1048576;
  const cache = new Map(),
    hidden = new Set();
  let program;
  if (gl) {
    program = gl.createProgram();
    for (const [type, code] of [
      [
        gl.VERTEX_SHADER,
        `#version 300 es
 layout(location=0) in vec2 xy;
 uniform vec2 scale,offset;
 void main(){gl_Position=vec4(xy*scale+offset,0.,1.);gl_PointSize=6.;}`,
      ],
      [
        gl.FRAGMENT_SHADER,
        `#version 300 es
 precision highp float;
 uniform vec3 color;
 out vec4 pixel;
 void main(){pixel=vec4(color,1.);}`,
      ],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw Error("Không tạo được bộ vẽ GPU.");
    gl.useProgram(program);
    gl.enableVertexAttribArray(0);
  }
  function center(b) {
    return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  }
  const [ox, oy] = center(bounds);
  const scale = () =>
    zoom *
    0.82 *
    Math.min(
      canvas.width / Math.max(1e-6, bounds[2] - bounds[0]),
      canvas.height / Math.max(1e-6, bounds[3] - bounds[1]),
    );
  function trim() {
    while (bytes > limit && cache.size > 1) {
      const [block, v] = cache.entries().next().value;
      cache.delete(block);
      bytes -= v.n * 8;
      if (gl) gl.deleteBuffer(v.buffer);
    }
  }
  async function render(epoch) {
    const w = canvas.width,
      h = canvas.height,
      s = scale(),
      cx = ox + panX,
      cy = oy + panY;
    if (epoch !== generation) return;
    if (gl) {
      gl.viewport(0, 0, w, h);
      gl.clearColor(0.06, 0.15, 0.19, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(
        gl.getUniformLocation(program, "scale"),
        (2 * s) / w,
        (2 * s) / h,
      );
    } else ctx.clearRect(0, 0, w, h);
    let vertices = 0;
    for (const block of blocks) {
      const { layer, bounds: b, start, size } = block;
      if (
        hidden.has(layer) ||
        b[2] < cx - w / (2 * s) ||
        b[0] > cx + w / (2 * s) ||
        b[3] < cy - h / (2 * s) ||
        b[1] > cy + h / (2 * s)
      )
        continue;
      let v = cache.get(block);
      if (!v) {
        const a = new Float64Array(
          await blob.slice(start, start + size).arrayBuffer(),
        );
        if (epoch !== generation) return;
        const [x, y] = center(b);
        const packed = new Float32Array(a.length);
        for (let i = 0; i < a.length; i += 2) {
          packed[i] = a[i] - x;
          packed[i + 1] = a[i + 1] - y;
        }
        v = { x, y, n: a.length / 2 };
        if (gl) {
          v.buffer = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, v.buffer);
          gl.bufferData(gl.ARRAY_BUFFER, packed, gl.STATIC_DRAW);
        } else v.packed = packed;
        bytes += packed.byteLength;
      }
      cache.delete(block);
      cache.set(block, v);
      trim();
      const points = block.points;
      const color = colors[layer % colors.length],
        dx = (v.x - cx) * s,
        dy = (v.y - cy) * s;
      vertices += v.n;
      if (gl) {
        gl.bindBuffer(gl.ARRAY_BUFFER, v.buffer);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.uniform2f(
          gl.getUniformLocation(program, "offset"),
          (2 * dx) / w,
          (2 * dy) / h,
        );
        gl.uniform3fv(
          gl.getUniformLocation(program, "color"),
          color
            .slice(1)
            .match(/../g)
            .map((x) => parseInt(x, 16) / 255),
        );
        gl.drawArrays(points ? gl.POINTS : gl.LINES, 0, v.n);
      } else {
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.beginPath();
        for (let i = 0; i < v.n; i++) {
          const x = w / 2 + dx + v.packed[2 * i] * s,
            y = h / 2 - dy - v.packed[2 * i + 1] * s;
          if (points) ctx.fillRect(x - 2, y - 2, 4, 4);
          else if (i % 2) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
    }
    trim();
    statusLine.textContent =
      (gl ? "WebGL 2" : "Canvas 2D") +
      " · " +
      vertices.toLocaleString("vi-VN") +
      " đỉnh vẽ · " +
      zoom.toFixed(1) +
      "×";
  }
  function update() {
    const epoch = ++generation;
    requestAnimationFrame(() => {
      if (epoch === generation) render(epoch).catch(fail);
    });
  }
  function magnify(factor) {
    zoom = Math.min(100000, Math.max(0.3, zoom * factor));
    update();
  }
  layers.forEach(({ name, count }, i) => {
    const row = document.createElement("section"),
      label = document.createElement("label"),
      toggle = document.createElement("input"),
      save = document.createElement("a");
    toggle.type = "checkbox";
    toggle.checked = true;
    toggle.onchange = () => {
      if (toggle.checked) hidden.delete(i);
      else hidden.add(i);
      update();
    };
    label.style.color = colors[i % colors.length];
    label.append(toggle, name + " · " + count + " ");
    save.textContent = "Tải gốc";
    save.href = "#";
    save.onclick = async (e) => {
      e.preventDefault();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await file("source" + i));
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    };
    row.append(label, save);
    $("#layers").append(row);
  });
  $("#fit").onclick = () => {
    panX = panY = 0;
    zoom = 1;
    update();
  };
  $("#in").onclick = () => magnify(1.5);
  $("#out").onclick = () => magnify(1 / 1.5);
  canvas.onwheel = (e) => {
    e.preventDefault();
    magnify(e.deltaY < 0 ? 1.2 : 1 / 1.2);
  };
  canvas.onpointerdown = (e) => canvas.setPointerCapture(e.pointerId);
  canvas.onpointermove = (e) => {
    if (canvas.hasPointerCapture(e.pointerId)) {
      panX -= e.movementX / scale();
      panY += e.movementY / scale();
      update();
    }
  };
  onresize = () => {
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    update();
  };
  onresize();
}
start().catch(fail);
