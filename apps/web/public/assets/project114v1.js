import { copies, openCopy, discard } from "./store114v1.js";
const el = (id) => document.getElementById(id),
  canvas = document.querySelector("canvas"),
  ctx = canvas.getContext("2d");
const message = (s) => (el("status").textContent = s);
const frameParams=new URLSearchParams(location.hash.slice(1));
const embedded=parent!==window&&frameParams.has("embedded")&&/^[0-9a-f-]{36}$/.test(frameParams.get("nonce")??"");
const cold = parent===window && /^\/app(?:\/|$)/.test(location.pathname);
const persistentEditor = embedded || cold;
const directScope = (() => {
  if (!cold) return;
  const m = /^\/app\/organizations\/([^/]+)\/projects\/([^/]+)\/map\/?$/.exec(location.pathname);
  const q = new URLSearchParams(location.search);
  const org = m?.[1] ?? q.get('ovg_org'), project = m?.[2] ?? q.get('ovg_project');
  if (org && project) return [org.toLowerCase(),project.toLowerCase()];
})();
if (cold) {
  el('cold-help').hidden=false;
  el('remove').hidden=true;
  el('resume').hidden=false;
  el('resume').onclick=()=>location.reload();
}
const notify=(type)=>{if(embedded)parent.postMessage({channel:"ovg114",nonce:frameParams.get("nonce"),type},location.origin);};
if(embedded){
  el("login").hidden=true;el("remove").hidden=true;el("close").hidden=true;
  let opening=false;
  addEventListener("message",(event)=>{
    const m=event.data;
    if(event.origin!==location.origin||event.source!==parent||opening||m?.channel!=="ovg114"||m.type!=="unlock"||
      m.nonce!==frameParams.get("nonce")||m.id!==frameParams.get("embedded")||typeof m.pass!=="string")return;
    opening=true;
    run(async()=>{
      const project=await openCopy(m.id,m.pass);
      if(project.owner!==m.owner||project.base.organizationId!==m.scope?.organizationId||project.base.projectId!==m.scope?.projectId)
        throw Error("Bản sao không thuộc tài khoản hoặc dự án này.");
      show(project,m.id);notify("ready");
    });
  });
  notify("waiting");
}
async function run(fn) {
  try {
    await fn();
  } catch (e) {
    message(e.message);notify('error');
  }
}
run(async () => {
  const ids = await copies();
  for (const id of ids) el("copy").add(new Option(id.slice(0, 12), id));
  if (ids.includes(location.hash.slice(1)))
    el("copy").value = location.hash.slice(1);
  if (!ids.length) message("Chưa có bản tải trên trình duyệt này.");
});
el("remove").onclick = () =>
  run(async () => {
    if (confirm("Xóa vĩnh viễn cả các sửa đổi chưa đồng bộ?")) {
      await discard(el("copy").value, el("pass").value);
      location.reload();
    }
  });
el("login").onsubmit = (e) => {
  e.preventDefault();
  const id = el("copy").value,
    pass = el("pass").value;
  el("pass").value = "";
  el("login").hidden = true;
  message("Đang mở…");
  run(async () => {
    try {
      const project = await openCopy(id, pass);
      if(directScope&&(project.base.organizationId!==directScope[0]||project.base.projectId!==directScope[1]))
        throw Error('Bản tải không thuộc dự án trong liên kết này.');
      show(project, id);
    } catch (e) {
      el("login").hidden = false;
      throw e;
    }
  });
};
el("close").onclick = () => location.reload();
function show({ title, store, layers, base, date, edit, total }, id) {
  el("project").hidden = false;
  el("title").textContent =
    title + " · " + layers.length + " lớp · " + total + " đối tượng";
  el("date").textContent =
    id.slice(0, 12) + " · " + new Date(date).toLocaleString("vi-VN");
  message("");
  const meta = new Map(layers.map((l) => [l.id, l])),
    visible = new Set(),
    styles = new Map();
  let x = 0,
    y = 0,
    z = 1,
    selected,
    drag,
    queued = false;
  const cx = () => canvas.width / 2,
    cy = () => canvas.height / 2;
  function draw() {
    queued = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const rows = store.query(
      x - cx() / z,
      y - cy() / z,
      x + cx() / z,
      y + cy() / z,
    );
    for (const r of rows) {
      if (!visible.has(r.layer)) continue;
      const g = store.geometry(r.h),
        s = styles.get(r.layer);
      ctx.fillStyle = ctx.strokeStyle =
        selected?.h === r.h ? "#df4b12" : s?.color || "#047a74";
      ctx.lineWidth = selected?.h === r.h ? 4 : s?.width || 2;
      const type = g.type.replace("Multi", "");
      for (const part of g.type.startsWith("Multi")
        ? g.coordinates
        : [g.coordinates]) {
        ctx.beginPath();
        if (type === "Point") {
          ctx.arc(
            cx() + (part[0] - x) * z,
            cy() - (part[1] - y) * z,
            s?.radius || 4,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        } else
          for (const line of type === "Polygon" ? part : [part]) {
            line.forEach(([a, b], i) =>
              ctx[i ? "lineTo" : "moveTo"](
                cx() + (a - x) * z,
                cy() - (b - y) * z,
              ),
            );
          }
        if (type === "Polygon") {
          ctx.globalAlpha = 0.2;
          ctx.fill("evenodd");
          ctx.globalAlpha = 1;
        }
        ctx.stroke();
      }
    }
  }
  function render() {
    if (!queued) {
      queued = true;
      requestAnimationFrame(draw);
    }
  }
  function fit(rows) {
    let a = Infinity,
      b = Infinity,
      c = -Infinity,
      d = -Infinity;
    function visit(p) {
      if (Array.isArray(p[0])) p.forEach(visit);
      else {
        a = Math.min(a, p[0]);
        b = Math.min(b, p[1]);
        c = Math.max(c, p[0]);
        d = Math.max(d, p[1]);
      }
    }
    for (const row of rows) {
      const g = store.geometry(row.h);
      if (g) visit(g.coordinates);
    }
    if (isFinite(a)) {
      x = (a + c) / 2;
      y = (b + d) / 2;
      z =
        0.85 *
        Math.min(
          canvas.width / Math.max(0.001, c - a),
          canvas.height / Math.max(0.001, d - b),
        );
    }
    render();
  }
  for (const [i, l] of layers.entries()) {
    const ref = base.config.layers.find((r) => r.layer_id === l.id);
    styles.set(l.id, ref?.style);
    const label = document.createElement("label"),
      check = document.createElement("input");
    check.type = "checkbox";
    check.checked = ref?.visible ?? true;
    if (check.checked) visible.add(l.id);
    check.onchange = () => {
      if (check.checked) visible.add(l.id);
      else visible.delete(l.id);
      render();
    };
    label.append(
      check,
      document.createTextNode(
        " " +
          (ref?.group ? ref.group + " / " : "") +
          l.name +
          " · " +
          (l.featureCount ?? "–"),
      ),
    );
    el("layers").append(label);
  }
  let vertex;
  let dirty=false,saving=false,saveTimer,editVersion=0;
  function choose(row) {
    if(persistentEditor&&(dirty||saving))return;
    vertex = null;
    el("move").checked = false;
    selected = row;
    const l = meta.get(row.layer);
    el("feature").textContent = l.name + " · " + row.id;
    el("props").value = JSON.stringify(row.properties, null, 2);
    el("props").readOnly = !l.canAttributes;
    el("shape").value = JSON.stringify(store.geometry(row.h));
    el("shape").readOnly = !l.canGeometry || l.nativeCrs !== 4326;
    el("move").disabled = el("shape").readOnly;
    el("edit").hidden = false;
    el("save").disabled = el("props").readOnly && el("shape").readOnly;
    render();
  }
  const scheduleSave=()=>{clearTimeout(saveTimer);saveTimer=setTimeout(()=>el('edit').requestSubmit(),650);};
  const changed=()=>{
    if(!persistentEditor||!selected)return;
    editVersion++;
    dirty=true;
    if(cold){el('resume').disabled=true;el('close').disabled=true;}
    notify('dirty');
    if(!saving)scheduleSave();
  };
  if(persistentEditor){
    el('props').oninput=changed;el('shape').oninput=changed;
    addEventListener('beforeunload',e=>{if(dirty||saving){e.preventDefault();e.returnValue='';}});
  }
  el("edit").onsubmit = (e) => {
    e.preventDefault();
    run(async () => {
      if(saving||!selected)return;
      clearTimeout(saveTimer);
      const row = selected, version = editVersion;
      saving=true;
      try{await edit(row.layer, {
        type: "Feature",
        id: row.id,
        properties: JSON.parse(el("props").value),
        geometry: JSON.parse(el("shape").value),
      });
      }finally{
        saving=false;
        if(version!==editVersion)scheduleSave();
      }
      if(version!==editVersion)return;
      dirty=false;
      if(cold){el('resume').disabled=false;el('close').disabled=false;}
      notify('saved');
      if (row === selected) choose(store.rows.get(row.h));
      el("results").replaceChildren();
      message("Đã lưu trên máy · chưa đồng bộ");
    });
  };
  function list(rows) {
    const results = el("results");
    results.replaceChildren();
    for (const r of rows) {
      const btn = document.createElement("button");
      btn.textContent = meta.get(r.layer).name + " · " + r.id;
      btn.onclick = () => {
        const row = store.rows.get(r.h);
        choose(row);
        fit([row]);
      };
      results.append(btn);
    }
    if (rows.length === 1) choose(store.rows.get(rows[0].h));
  }
  el("search").oninput = (e) => {
    const q = e.target.value.toLowerCase(),
      found = [];
    if (q)
      for (const row of store.rows.values()) {
        if (
          (row.id + " " + JSON.stringify(row.properties))
            .toLowerCase()
            .includes(q)
        )
          found.push(row);
        if (found.length === 50) break;
      }
    list(found);
  };
  window.onresize = () => {
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    render();
  };
  window.onresize();
  el("fit").onclick = () => fit(store.rows.values());
  el("fit").click();
  const zoom = (f) => {
    z = Math.min(1e10, Math.max(0.1, z * f));
    render();
  };
  el("plus").onclick = () => zoom(2);
  el("minus").onclick = () => zoom(0.5);
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom(e.deltaY < 0 ? 1.3 : 1 / 1.3);
  };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x, y, a: e.offsetX, b: e.offsetY };
  };
  canvas.onpointermove = (e) => {
    if (drag) {
      x = drag.x - (e.offsetX - drag.a) / z;
      y = drag.y + (e.offsetY - drag.b) / z;
      render();
    }
  };
  canvas.onpointercancel = () => (drag = null);
  canvas.onpointerup = (e) => {
    if (!drag) return;
    if (Math.hypot(e.offsetX - drag.a, e.offsetY - drag.b) < 5) {
      const u = x + (e.offsetX - cx()) / z,
        v = y - (e.offsetY - cy()) / z,
        r = 7 / z;
      if (el("move").checked && selected) {
        drag = null;
        run(async () => {
          const g = JSON.parse(el("shape").value);
          if (!vertex) {
            let best = 12 / z,
              path;
            function nearest(p, indices) {
              if (Array.isArray(p[0]))
                p.forEach((child, i) => nearest(child, [...indices, i]));
              else {
                const d = Math.hypot(p[0] - u, p[1] - v);
                if (d < best) {
                  best = d;
                  path = indices;
                }
              }
            }
            nearest(g.coordinates, []);
            if (!path) throw Error("Cần chạm gần đỉnh hơn.");
            vertex = { path, g };
            message("Chạm vị trí mới của đỉnh.");
          } else {
            if (JSON.stringify(vertex.g) !== JSON.stringify(g))
              throw Error("Hình đã đổi. Chọn lại đối tượng.");
            const path = vertex.path;
            const parent = path
              .slice(0, -1)
              .reduce((a, i) => a[i], g.coordinates);
            const i = path.at(-1),
              point = path.length ? parent[i] : parent;
            point[0] = u;
            point[1] = v;
            if (
              g.type.endsWith("Polygon") &&
              (i === 0 || i === parent.length - 1)
            )
              parent[0] = parent[parent.length - 1] = point;
            el("shape").value = JSON.stringify(g);
            el("move").checked = false;
            vertex = null;
            if(persistentEditor)changed();else message("Đã đổi tọa độ. Nhấn Lưu trên máy để áp dụng.");
          }
        });
        return;
      }
      list(
        store
          .query(u - r, v - r, u + r, v + r)
          .filter((f) => visible.has(f.layer))
          .slice(0, 50),
      );
    }
    drag = null;
  };
}
