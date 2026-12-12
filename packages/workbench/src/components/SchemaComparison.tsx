import React from "react";
import type { DocTypeMetadata } from "../types";

function printable(value: unknown): string {
  if (value === undefined) return "—";
  if (Array.isArray(value)) return "[" + value.map(printable).join(", ") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.entries(value).filter(([,v]) => v !== undefined)
      .sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => k + " = " + printable(v)).join(", ") + "}";
  }
  return JSON.stringify(value);
}

export function SchemaComparison({from, to}: {from: DocTypeMetadata; to: DocTypeMetadata}) {
  const rows: string[][] = [];
  function compare(key: string, old: unknown, next: unknown) {
    const a = printable(old), b = printable(next);
    if (a !== b) rows.push([key, a, b]);
  }
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (["app", "version", "fields"].includes(key)) continue;
    compare(key, from[key as keyof DocTypeMetadata], to[key as keyof DocTypeMetadata]);
  }
  const previous = new Map(from.fields.map(f => [f.name, f]));
  const proposed = new Map(to.fields.map(f => [f.name, f]));
  for (const key of new Set([...previous.keys(), ...proposed.keys()])) {
    compare(key, previous.get(key), proposed.get(key));
  }
  compare("Thứ tự trường", from.fields.map(f => f.name), to.fields.map(f => f.name));
  if (!rows.length) return <p className="field-hint">Nội dung trùng với phiên bản hiện tại.</p>;
  return <div className="schema-table-wrap">
    <table className="schema-table" style={{tableLayout:"fixed",width:"100%"}}>
      <caption>So sánh cấu trúc · {rows.length} thay đổi</caption>
      <thead><tr><th>Thuộc tính</th><th>Hiện tại · v{from.version}</th><th>Đề xuất</th></tr></thead>
      <tbody>{rows.map((row,i) => <tr key={i}>{row.map((value,j) =>
        <td key={j} style={{whiteSpace:"normal",overflowWrap:"anywhere"}}>{value}</td>)}</tr>)}</tbody>
    </table>
    <p className="field-hint">Máy chủ sẽ kiểm tra xung đột với dữ liệu, quy trình và phiên bản khi lưu. Khôi phục cấu trúc không khôi phục các bản ghi.</p>
  </div>;
}
