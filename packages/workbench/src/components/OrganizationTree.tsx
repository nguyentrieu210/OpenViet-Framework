import React, { useState } from "react";
import { Alert, Button } from "@arco-design/web-react";
import { organizationRequest } from "../identity/organizations";
import { useWorkbench } from "../WorkbenchContext";
import type { RegisteredDocType } from "../types";
import { useTenantDirectory } from "./RecordAccessPanels";

const kinds = { company: "Công ty", branch: "Chi nhánh", department: "Phòng ban", team: "Nhóm" };
type Unit = { code: string; name: string; kind: keyof typeof kinds; parent: string | null; manager: string | null; members: string[]; link_value: string | null };
type Filter = { role: string; app: string; doctype: string; field: string; descendants: boolean };
type Structure = { revision: number | null; units: Unit[]; filters: Filter[] };
const endpoint = "/api/organization/structure";
const blank: Unit = { code: "", name: "", kind: "department", parent: null, manager: null, members: [], link_value: null };

export function OrganizationTree({ docs, roles }: { docs: RegisteredDocType[]; roles: {name: string; label: string}[] }) {
  const { authToken } = useWorkbench();
  const [data, setData] = useState<Structure>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [unit, setUnit] = useState(blank);
  const [role, setRole] = useState("");
  const [path, setPath] = useState("");
  const [below, setBelow] = useState(false);
  const {users, error: directoryError} = useTenantDirectory(!!data);
  const people = users.filter(u => u.user_type !== "website");
  const links = docs.flatMap(d => d.fields.filter(f => f.field_type === "link" && !f.target_doctype?.startsWith("@")).map(f =>
    ({ app: d.app, doctype: d.name, field: f.name, label: d.label + " · " + f.label })));
  function select(row?: Unit) {
    setEditing(!!row);
    setUnit(row ?? blank);
  }
  async function sync(next?: Structure) {
    setBusy(true);
    setError("");
    try {
      setData(await organizationRequest<Structure>(authToken, endpoint, next ? { method: "PUT", body: JSON.stringify(next) } : {}));
      select();
    } catch (err) { setError(String(err)); }
    finally { setBusy(false); }
  }
  const memberName = (id:string) => {
    const person = people.find(p=>p.user_id===id);
    const label = person?.display_name || id;
    const name = label.startsWith('identity:') ? 'Thành viên' : label;
    return person?.email && people.some(p=>p!==person && p.display_name===label) ? name+' · '+person.email : name;
  };
  function tree(parent: string | null): React.ReactNode {
    const children = data?.units.filter(row => row.parent === parent);
    return children?.length ? <ul>{children.map(row => <li key={row.code}>
      <Button size="small" type={editing && unit.code === row.code ? "primary" : "text"} onClick={() => select(row)}>
        {row.name} · {row.code}
      </Button> {kinds[row.kind]} · {row.members.length} thành viên
      {row.manager && " · " + memberName(row.manager)}
      {tree(row.code)}</li>)}</ul> : null;
  }
  return <details className="wb-access-panel" onToggle={e => {
    if (e.currentTarget.open && !data && !busy) void sync();
  }}>
    <summary>Cơ cấu tổ chức và phạm vi phòng ban</summary>
    {(error || directoryError) && <Alert type="error" content={error || directoryError} />}
    <Button size="small" loading={busy} onClick={() => void sync()}>Tải lại cơ cấu</Button>
    {data && <fieldset disabled={busy} className="form-section">
      <legend>Đơn vị · phiên bản {data.revision ?? 0}</legend>
      {tree(null)}
      <form onSubmit={e => {
        e.preventDefault();
        const units = editing ? data.units.map(row => row.code === unit.code ? unit : row) : [...data.units, unit];
        void sync({...data, units});
      }}>
        <div className="form-grid">
          <label>Mã đơn vị<input className="control" value={unit.code} required disabled={editing} onChange={e => setUnit({...unit, code: e.target.value})} /></label>
          <label>Tên đơn vị<input className="control" required value={unit.name} onChange={e => setUnit({...unit, name: e.target.value})} /></label>
          <label>Loại đơn vị<select className="control" value={unit.kind} onChange={e => setUnit({...unit, kind: e.target.value as Unit["kind"]})}>
            {Object.entries(kinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label>Trực thuộc<select className="control" value={unit.parent ?? ""} onChange={e => setUnit({...unit, parent: e.target.value || null})}>
            <option value="">Cấp cao nhất</option>{data.units.filter(row => row.code !== unit.code).map(row =>
              <option key={row.code} value={row.code}>{row.name}</option>)}</select></label>
          <label>Giá trị Link của đơn vị<input className="control" placeholder="ID bản ghi được liên kết" value={unit.link_value ?? ""} onChange={e => setUnit({...unit, link_value: e.target.value || null})} /></label>
          <label>Thành viên<select multiple className="control" style={{height: 108}} value={unit.members} onChange={e => {
            const members = Array.from(e.target.selectedOptions, o => o.value);
            setUnit({...unit, members, manager: unit.manager && members.includes(unit.manager) ? unit.manager : null});
          }}>{people.map(p => <option key={p.user_id} value={p.user_id}>{memberName(p.user_id)}</option>)}
            {unit.members.filter(id => !people.some(p => p.user_id === id)).map(id => <option key={id} value={id}>{id} · cần kiểm tra</option>)}
          </select></label>
          <label>Người phụ trách<select className="control" value={unit.manager ?? ""} onChange={e => setUnit({...unit, manager: e.target.value || null})}>
            <option value="">Chưa phân công</option>{unit.members.map(id => <option key={id} value={id}>{memberName(id)}</option>)}</select></label>
        </div>
        <Button type="primary" htmlType="submit" loading={busy}>{editing ? "Cập nhật đơn vị" : "Thêm đơn vị"}</Button>
        {editing && <Button onClick={() => select()}>Bỏ chọn</Button>}
        {editing && !data.units.some(row => row.parent === unit.code) && <Button status="danger" onClick={() => {
          if (window.confirm("Xóa đơn vị và phạm vi thành viên của " + unit.name + "?")) void sync({...data, units: data.units.filter(u => u.code !== unit.code)});
        }}>Xóa đơn vị</Button>}
      </form>
      <h3>Giới hạn bản ghi theo đơn vị</h3>
      <p>Vai trò chỉ được truy cập bản ghi có giá trị Link trùng với đơn vị của thành viên. Người chưa có đơn vị phù hợp sẽ bị từ chối. Người phụ trách vẫn cần quyền theo vai trò.</p>
      {data.filters.map((f, i) => <p key={i}>{f.role} · {f.app}.{f.doctype}.{f.field} · {f.descendants ? "Gồm cấp dưới" : "Đơn vị trực tiếp"}{" "}
        <Button status="danger" size="mini" onClick={() => {
          if (window.confirm("Gỡ giới hạn có thể mở rộng quyền xem. Tiếp tục?")) void sync({...data, filters: data.filters.filter((_, j) => j !== i)});
        }}>Gỡ giới hạn</Button></p>)}
      <form className="form-grid" onSubmit={e => {
        e.preventDefault();
        const [app, doctype, field] = path.split(".");
        void sync({...data, filters: [...data.filters, { role, app, doctype, field, descendants: below }]});
      }}>
        <label>Vai trò áp dụng<select required className="control" value={role} onChange={e => setRole(e.target.value)}><option value="">Chọn vai trò</option>
          {roles.map(r => <option key={r.name} value={r.name}>{r.label}</option>)}</select></label>
        <label>Trường Link<select required className="control" value={path} onChange={e => setPath(e.target.value)}><option value="">Chọn trường</option>
          {links.map(l => { const key = [l.app,l.doctype,l.field].join("."); return <option key={key} value={key}>{l.label} ({key})</option>; })}</select></label>
        <label><input type="checkbox" checked={below} onChange={e => setBelow(e.target.checked)} /> Bao gồm đơn vị cấp dưới</label>
        <Button htmlType="submit" disabled={busy || editing}>Thêm giới hạn</Button>
      </form>
    </fieldset>}
  </details>;
}
