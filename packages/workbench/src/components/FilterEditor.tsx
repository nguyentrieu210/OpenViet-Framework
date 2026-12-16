import { LookupField } from './LookupField';
import {widget,optionLabel} from './doctype/presentation';
import { useEffect, useState } from "react";
import { Alert, Button } from "@arco-design/web-react";
import type { FieldMetadata } from "../types";
import {
  filterValue,
  queryFieldName,
  metadataFieldName,
  type DataFilter,
  type FilterOperator,
} from "../dataQuery";

export const filterLabels: Record<FilterOperator, string> = {
  eq: "Bằng",
  ne: "Khác",
  gt: "Lớn hơn",
  gte: "Từ",
  lt: "Nhỏ hơn",
  lte: "Đến",
  contains: "Chứa",
  starts_with: "Bắt đầu bằng",
  in: "Một trong",
  is_null: "Để trống",
  is_not_null: "Có giá trị",
};
type Draft = { field: string; op: FilterOperator; text: string };
const drafts = (filters: DataFilter[]): Draft[] =>
  filters.map((f) => ({
    field: f.field,
    op: f.op,
    text: Array.isArray(f.value)
      ? f.value.join(", ")
      : f.value == null
        ? ""
        : String(f.value),
  }));
export function FilterEditor({
  fields,
  app="",
  embedded=false,
  value,
  onApply,
}: {
  fields: FieldMetadata[];
  app?: string;
  embedded?: boolean;
  value: DataFilter[];
  onApply: (filters: DataFilter[]) => void;
}) {
  const [rows, setRows] = useState<Draft[]>(() => drafts(value));
  const [error, setError] = useState("");
  useEffect(() => setRows(drafts(value)), [value]);
  const update = (index: number, patch: Partial<Draft>) =>
    setRows((prev) =>
      prev.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    );
  function apply() {
    try {
      const filters = rows.map((row) => {
        const field = fields.find(
          (f) => f.name === metadataFieldName(row.field),
        );
        if (!field) throw new Error("Trường lọc không còn được phép truy cập.");
        return {
          field: row.field,
          op: row.op,
          value: filterValue(row.text, field, row.op),
        };
      });
      setError("");
      onApply(filters);
    } catch (e) {
      setError(String(e));
    }
  }
  const body=(
      <div className="wb-filter-body">
        {rows.length>1&&<p>Khớp tất cả điều kiện</p>}
        {rows.map((row, index) => {
          const field = fields.find(
            (f) => f.name === metadataFieldName(row.field),
          );
          const renderer=field && widget(field);
          const single=row.op!=="in";
          const complex = ["json", "geolocation", "table"].includes(
            field?.field_type ?? "",
          );
          const ops = Object.keys(filterLabels).filter((op) => {
            if (complex) return ["is_null", "is_not_null"].includes(op);
            if (
              field?.field_type === "boolean" &&
              ["gt", "gte", "lt", "lte"].includes(op)
            )
              return false;
            return (
              !["contains", "starts_with"].includes(op) ||
              ![
                "integer",
                "decimal",
                "boolean",
                "date",
                "datetime",
                "time",
              ].includes(field?.field_type ?? "")
            );
          }) as FilterOperator[];
          return (
            <div className="wb-filter-row" key={index}>
              <select
                className="control"
                aria-label={"Trường lọc " + (index + 1)}
                value={row.field}
                onChange={(e) =>
                  update(index, {
                    field: e.target.value,
                    op: ["json", "geolocation"].includes(
                      fields.find(
                        (f) => queryFieldName(f.name) === e.target.value,
                      )?.field_type ?? "",
                    )
                      ? "is_not_null"
                      : "eq",
                    text: "",
                  })
                }
              >
                {fields.map((f) => (
                  <option key={f.name} value={queryFieldName(f.name)}>
                    {f.label}
                  </option>
                ))}
              </select>
              <select
                className="control"
                aria-label={"Điều kiện " + (index + 1)}
                value={row.op}
                onChange={(e) =>
                  update(index, { op: e.target.value as FilterOperator })
                }
              >
                {ops.map((op) => (
                  <option key={op} value={op}>
                    {filterLabels[op]}
                  </option>
                ))}
              </select>
              {!["is_null", "is_not_null"].includes(row.op) &&
                (renderer?.editor === "check" && single ? (
                  <select
                    className="control"
                    aria-label={"Giá trị lọc " + (index + 1)}
                    value={row.text}
                    onChange={(e) => update(index, { text: e.target.value })}
                  >
                    <option value="">Chọn</option>
                    <option value="true">Có</option>
                    <option value="false">Không</option>
                  </select>
                ) : renderer?.editor==="combobox" && single ? (
                  <LookupField label={"Giá trị lọc " + (index + 1)} allowText
                    value={row.text} placeholder="Giá trị"
                    options={(field?.options ?? []).map(value=>({value,label:optionLabel(app,value)}))}
                    onChange={text => update(index, {text})}/>
                ) : (
                  <input
                    type={single && ["date","time"].includes(renderer?.type??"") ? renderer?.type : "text"}
                    inputMode={single && renderer?.numeric ? "decimal" : undefined}
                    className="control"
                    aria-label={"Giá trị lọc " + (index + 1)}
                    value={row.text}
                    placeholder={
                      row.op === "in" ? "Phân cách bằng dấu phẩy" : "Giá trị"
                    }
                    onChange={(e) => update(index, { text: e.target.value })}
                  />
                ))}
              <Button
                size="mini"
                aria-label={"Xóa điều kiện " + (index + 1)}
                onClick={() =>
                  setRows((prev) => prev.filter((_, i) => i !== index))
                }
              >
                Xóa
              </Button>
            </div>
          );
        })}
        {error && <Alert type="error" content={error} />}
        <div className="panel-actions">
          <Button
            size="small"
            disabled={!fields.length || rows.length >= 20}
            onClick={() =>
              setRows((prev) => [
                ...prev,
                {
                  field: queryFieldName(fields[0].name),
                  op: ["json", "geolocation"].includes(fields[0].field_type)
                    ? "is_not_null"
                    : "eq",
                  text: "",
                },
              ])
            }
          >
            + Điều kiện
          </Button>
          <Button size="small" type="primary" disabled={!rows.length&&!value.length} onClick={apply}>
            Áp dụng bộ lọc
          </Button>
          {(rows.length>0||value.length>0)&&<Button
            size="small"
            onClick={() => {
              setRows([]);
              setError("");
              onApply([]);
            }}
          >
            Xóa bộ lọc
          </Button>}
        </div>
      </div>
  );
  return embedded?body:<details className="wb-filter-editor">
    <summary>Bộ lọc{value.length ? " (" + value.length + ")" : ""}</summary>{body}
  </details>;
}
