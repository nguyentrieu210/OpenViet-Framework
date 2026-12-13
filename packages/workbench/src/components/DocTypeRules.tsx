import { ConditionEditor } from "./ConditionEditor";
import React from "react";
import { Button } from "@arco-design/web-react";
import type { DocTypeMetadata, RegisteredDocType } from "../types";

export function DocTypeRules({doc, set, childDocs}: {childDocs: RegisteredDocType[]; doc: DocTypeMetadata; set: (next: DocTypeMetadata) => void}) {
  const {fields, business_rules: rules = [], formulas = [], unique_together: groups = []} = doc;
  const keys = fields.filter(f => f.name && f.required &&
    ["integer","text","date","datetime","time","phone","email","link"].includes(f.field_type));
  const tables = fields.filter(f => f.name && f.required && f.field_type === "table");
  const numbers = fields.filter(f => f.name && f.required && ["decimal","integer"].includes(f.field_type)
    && !formulas.some(rule => rule.target === f.name));
  const targets = fields.filter(f => f.name && f.field_type === "decimal" && f.read_only && f.default == null);
  return <fieldset className="form-section">
    <legend>Ràng buộc và công thức trên máy chủ</legend>
    {!doc.is_child && <>
    <label className="checkbox-row"><input type="checkbox" checked={!!doc.is_single}
      disabled={!!(doc.workflow || doc.is_submittable || doc.naming_series || rules.some(r => r.action === "naming_series"))}
      onChange={e => set({...doc, is_single: e.target.checked})} />
      Một bản ghi cho mỗi tổ chức (Single)</label>
    <h3>Khóa duy nhất nhiều trường</h3>
    <p className="field-hint">Chọn từ 2 đến 8 trường bắt buộc cho mỗi khóa. Ví dụ, số đơn hàng và số dòng.</p>
    {groups.map((group,i) => <fieldset key={i}><legend>Khóa {i+1}</legend>
      {[...new Set([...keys.map(f => f.name), ...group])].map(key => <label className="checkbox-row" key={key}>
        <input type="checkbox" checked={group.includes(key)} disabled={group.length >= 8 && !group.includes(key)}
          onChange={e => set({...doc, unique_together: groups.map((g,j) => i !== j ? g :
            e.target.checked ? [...g,key] : g.filter(k => k !== key))})} />
        {keys.find(f => f.name === key)?.label || key}</label>)}
      <Button size="mini" onClick={() => set({...doc, unique_together: groups.filter((_,j) => i !== j)})}>Bỏ khóa</Button></fieldset>)}
    <Button size="small" disabled={keys.length < 2 || groups.length >= 16}
      onClick={() => set({...doc, unique_together: [...groups, []]})}>Thêm khóa</Button>
    <h3>Công thức</h3>
    <p className="field-hint">Kết quả cần trường Decimal chỉ đọc, không có giá trị mặc định. Dùng các trường số bắt buộc hoặc cộng từng dòng của bảng con bắt buộc.</p>
    {formulas.map((rule,i) => {
      function update(patch: Partial<typeof rule>) {
        set({...doc, formulas: formulas.map((r,j) => i === j ? {...r,...patch} : r)});
      }
      const aggregate = rule.operator === "sum" || rule.operator === "sum_product";
      const table = tables.find(f => f.name === rule.left);
      const columns = childDocs.find(d => d.app+"."+d.name === table?.child_doctype ||
        (d.app === "custom" && d.name === table?.child_doctype))?.fields.filter(f =>
          f.required && ["decimal","integer"].includes(f.field_type)) ?? [];
      const keys = rule.right.split(",");
      function column(i: number, label: string) {
        return <label>{label}<select className="control" required value={keys[i] ?? ""}
          onChange={e => {
            const next = [...keys];
            next[i] = e.target.value;
            update({right: next.join(",")});
          }}><option value="">Chọn cột</option>
          {columns.map(c => <option key={c.name} value={c.name}>{c.label}</option>)}
        </select></label>;
      }
      function field(key: "left" | "right" | "target", title: string) {
        const choices = key === "target" ? targets.filter(f => !formulas.some((other,j) => j !== i && other.target === f.name)) : aggregate ? tables : [...numbers, ...targets.filter(t => formulas.slice(0,i).some(prev => prev.target === t.name))];
        return <label>{title}<select className="control" required value={rule[key]} onChange={e => update(aggregate && key === "left" ? {left: e.target.value, right: ""} : {[key]: e.target.value})}>
          <option value="">Chọn trường</option>
          {choices.map(f => <option key={f.name} value={f.name}>{f.label} ({f.name})</option>)}</select></label>;
      }
      return <div className="form-grid" key={i}>
        {field("target","Kết quả")}{field("left",aggregate ? "Bảng nguồn" : "Vế trái")}
        <label>Phép tính<select className="control" value={rule.operator} onChange={e => update({operator: e.target.value as typeof rule.operator, left:"", right:""})}>
          <option value="multiply">× Nhân</option><option value="add">+ Cộng</option><option value="subtract">− Trừ</option>
          <option value="sum">Tổng một cột</option>
          <option value="sum_product">Tổng tích hai cột</option>
        </select></label>
        {aggregate ? column(0,"Cột cần cộng") : field("right","Vế phải")}
        {rule.operator === "sum_product" && column(1,"Cột nhân")}
        <Button size="mini" onClick={() => set({...doc, formulas: formulas.filter((_,j) => i !== j)})}>Bỏ công thức</Button>
      </div>;
    })}
    <Button size="small" disabled={formulas.length >= Math.min(32, targets.length) || (!numbers.length && !tables.length && !formulas.length)}
      onClick={() => set({...doc, formulas: [...formulas, {target: "", left: "", operator: "multiply", right: ""}]})}>Thêm công thức</Button>
    </>}
    <h3>Quy tắc nghiệp vụ</h3>
    <p className="field-hint">{doc.is_child ? "Máy chủ kiểm tra từng dòng khi lưu phiếu cha." : "Máy chủ kiểm tra sau khi tính công thức. Khi tạo chứng từ, mẫu mã đầu tiên thỏa điều kiện sẽ được dùng."}</p>
    {rules.map((rule,i) => {
      function update(patch: Partial<typeof rule>) {
        set({...doc, business_rules: rules.map((r,j) => i === j ? {...r,...patch} : r)});
      }
      return <fieldset key={i}><legend>Quy tắc {i+1}</legend>
        <ConditionEditor fields={fields} value={rule.when} onChange={when => update({when})} />
        <div className="form-grid">
          <label>Hành động khi khớp<select className="control" value={rule.action}
            onChange={e => update({action: e.target.value as typeof rule.action, value: ""})}>
            <option value="reject">Chặn lưu</option>
            {!doc.is_single && !doc.is_child && <option value="naming_series">Chọn mẫu mã</option>}
          </select></label>
          <label>{rule.action === "reject" ? "Thông báo lỗi" : "Mẫu mã tự động"}
            <input className="control" required value={rule.value} placeholder={rule.action === "reject" ? "Số lượng phải dương" : "PO-.YYYY.-.####"}
              onChange={e => update({value: e.target.value})} /></label>
          <Button size="mini" onClick={() => set({...doc, business_rules: rules.filter((_,j) => j !== i)})}>Bỏ quy tắc</Button>
        </div>
      </fieldset>;
    })}
    <Button size="small" disabled={rules.length >= 32} onClick={() =>
      set({...doc, business_rules: [...rules,{when: [], action: "reject", value: ""}]})}>Thêm quy tắc</Button>
  </fieldset>;
}
