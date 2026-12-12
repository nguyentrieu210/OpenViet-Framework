import React, { useState } from "react";
import { TableAssistant, type TableRange } from "./TableAssistant";
import { Alert, Button } from "@arco-design/web-react";
import type {
  FieldMetadata,
  RegisteredDocType,
  ValidationError,
} from "../types";
import {
  ScalarFieldControl,
  type AttachmentContext,
} from "./ScalarFieldControl";
import { fieldInputValue, fieldPayload, conditionsMatch } from "../fieldValues";

export type ChildRowValues = Record<string, string | boolean>;
export function createDefaultChildRow(doc: RegisteredDocType): ChildRowValues {
  return Object.fromEntries(
    doc.fields.map((f) => [
      f.name,
      f.field_type === "boolean"
        ? f.default === true
        : fieldInputValue(f, f.default),
    ]),
  );
}
export function createSampleChildRow(doc: RegisteredDocType): ChildRowValues {
  const row = createDefaultChildRow(doc);
  for (const f of doc.fields) {
    if (row[f.name] !== "" && row[f.name] !== false) continue;
    if (f.field_type === "boolean") row[f.name] = true;
    else if (["integer", "decimal"].includes(f.field_type)) row[f.name] = "1";
    else if (f.field_type === "date")
      row[f.name] = new Date().toISOString().slice(0, 10);
    else if (f.field_type === "datetime")
      row[f.name] = fieldInputValue(f, new Date().toISOString());
    else if (f.field_type === "time") row[f.name] = "08:00";
    else if (f.field_type === "select") row[f.name] = f.options?.[0] ?? "";
    else if (f.field_type === "json") row[f.name] = "{}";
    else if (f.field_type === "geolocation")
      row[f.name] = '{"lat":10.8,"lon":106.7}';
    else if (f.field_type === "email") row[f.name] = "user@example.com";
    else if (f.field_type === "url") row[f.name] = "https://example.com";
    else if (f.field_type === "color") row[f.name] = "#1677ff";
    else if (!["attach", "image", "link"].includes(f.field_type))
      row[f.name] = f.label + " mẫu";
  }
  return row;
}
export function childRowsToPayload(
  doc: RegisteredDocType,
  rows: ChildRowValues[],
): Record<string, unknown>[] {
  return rows.map((row) => {
    const result: Record<string, unknown> = {};
    for (const f of doc.fields) {
      const value = row[f.name];
      if (f.field_type === "boolean") result[f.name] = Boolean(value);
      else if (typeof value === "string" && value !== "")
        result[f.name] = fieldPayload(f, value);
    }
    return result;
  });
}
interface Props {
  panel: string;
  baseId: string;
  parentApp: string;
  field: FieldMetadata;
  childDoc: RegisteredDocType;
  rows: ChildRowValues[];
  locked: boolean;
  fieldErrorMap: Map<string, ValidationError[]>;
  attachment?: AttachmentContext;
  onChange: (rows: ChildRowValues[], clearedPath?: string) => void;
}
export function ChildTableEditor({
  panel,
  baseId,
  parentApp,
  field,
  childDoc,
  rows,
  locked,
  fieldErrorMap,
  attachment,
  onChange,
}: Props) {
  const [range, setRange] = useState<TableRange>();
  const [paste, setPaste] = useState("");
  const [pasteError, setPasteError] = useState("");
  const columns = childDoc.fields.filter((f) => f.field_type !== "table");
  const editable = columns.filter((f) => !f.read_only);
  function update(row: number, name: string, value: string | boolean) {
    onChange(
      rows.map((r, i) => (i === row ? { ...r, [name]: value } : r)),
      field.name + "[" + row + "]." + name,
    );
  }
  function move(index: number, direction: number) {
    const target = index + direction;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next, field.name);
  }
  function appendClipboard() {
    try {
      const lines = paste.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
      if (!paste.trim() || lines.length > 500)
        throw new Error("Dán từ 1 đến 500 dòng mỗi lần.");
      const added = lines.map((line, index) => {
        const cells = line.split("\t");
        if (cells.length > editable.length)
          throw new Error("Dòng " + (index + 1) + " có quá nhiều cột.");
        if (cells.some((cell) => cell.includes('"')))
          throw new Error(
            "Ô chứa dấu nháy hoặc nhiều dòng: nhập trực tiếp để giữ đúng nội dung.",
          );
        const row = createDefaultChildRow(childDoc);
        editable.forEach((col, i) => {
          const cell = cells[i] ?? "";
          if (col.field_type === "boolean") {
            if (!["", "true", "false", "1", "0", "Có", "Không"].includes(cell))
              throw new Error(
                "Giá trị Có/Không không hợp lệ ở dòng " + (index + 1),
              );
            row[col.name] = ["true", "1", "Có"].includes(cell);
          } else row[col.name] = cell;
        });
        return row;
      });
      onChange([...rows, ...added], field.name);
      setPaste("");
      setPasteError("");
    } catch (e) {
      setPasteError(String(e));
    }
  }
  return (
    <div className="child-table-wrap">
      <div className="schema-table-wrap">
        <table className="schema-table child-table">
          <caption>
            {field.label} ({rows.length} dòng)
          </caption>
          <thead>
            <tr>
              <th>#</th>
              {columns.map((col) => (
                <th key={col.name} data-ai-column={range?.name === col.name || undefined}>
                  {col.label}
                  {col.required ? " *" : ""}
                </th>
              ))}
              {!locked && <th>Thao tác</th>}
            </tr>
          </thead>
          <tbody>
            {!rows.length ? (
              <tr>
                <td colSpan={columns.length + 2} className="table-empty-cell">
                  Chưa có dòng dữ liệu.
                </td>
              </tr>
            ) : (
              rows.map((row, index) => {
                const current = Object.fromEntries(
                  columns.map((f) => [
                    f.name,
                    typeof row[f.name] === "string"
                      ? fieldPayload(f, row[f.name] as string)
                      : row[f.name],
                  ]),
                );
                return (
                  <tr key={index}>
                    <td>{index + 1}</td>
                    {columns.map((col) => {
                      const path = field.name + "[" + index + "]." + col.name;
                      const errors = fieldErrorMap.get(path) ?? [];
                      const id =
                        baseId +
                        "-" +
                        field.name +
                        "-" +
                        index +
                        "-" +
                        col.name;
                      const readOnly =
                        locked ||
                        col.read_only ||
                        conditionsMatch(
                          col.read_only_when,
                          current,
                          childDoc.fields,
                        );
                      const visible =
                        !col.visible_when?.length ||
                        conditionsMatch(
                          col.visible_when,
                          current,
                          childDoc.fields,
                        );
                      const highlighted = range?.name === col.name && index + 1 >= range.first && index + 1 <= range.last;
                      return (
                        <td key={col.name} data-ai-selected={highlighted || undefined}>
                          {!visible ? (
                            <span>—</span>
                          ) : col.field_type === "boolean" ? (
                            <input
                              id={id}
                              type="checkbox"
                              aria-label={col.label + " dòng " + (index + 1)}
                              checked={Boolean(row[col.name])}
                              disabled={readOnly}
                              onChange={(e) =>
                                update(index, col.name, e.target.checked)
                              }
                            />
                          ) : (
                            <ScalarFieldControl
                              field={{
                                ...col,
                                required:
                                  col.required ||
                                  conditionsMatch(
                                    col.required_when,
                                    current,
                                    childDoc.fields,
                                  ),
                              }}
                              id={id}
                              value={
                                typeof row[col.name] === "string"
                                  ? (row[col.name] as string)
                                  : ""
                              }
                              locked={readOnly}
                              hasError={errors.length > 0}
                              describedBy={
                                errors.length ? id + "-error" : undefined
                              }
                              parentApp={parentApp}
                              compact
                              attachment={attachment}
                              onChange={(value) =>
                                update(index, col.name, value)
                              }
                            />
                          )}
                          {!!errors.length && (
                            <p className="field-error" id={id + "-error"}>
                              {errors.map((e) => e.message).join("; ")}
                            </p>
                          )}
                        </td>
                      );
                    })}
                    {!locked && (
                      <td>
                        <div className="panel-actions">
                          <Button
                            size="mini"
                            disabled={index === 0}
                            aria-label={"Đưa dòng " + (index + 1) + " lên"}
                            onClick={() => move(index, -1)}
                          >
                            ↑
                          </Button>
                          <Button
                            size="mini"
                            disabled={index === rows.length - 1}
                            aria-label={"Đưa dòng " + (index + 1) + " xuống"}
                            onClick={() => move(index, 1)}
                          >
                            ↓
                          </Button>
                          <Button
                            size="mini"
                            status="danger"
                            aria-label={"Xóa dòng " + (index + 1)}
                            onClick={() =>
                              onChange(
                                rows.filter((_, i) => i !== index),
                                field.name,
                              )
                            }
                          >
                            Xóa
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {!locked && (
        <div className="child-table-footer">
          {rows.length > 0 && (
            <TableAssistant
              document={attachment}
              table={field.name}
              highlight={setRange}
              panel={panel}
              id={baseId + "-" + field.name}
              label={field.label}
              columns={editable}
              rows={rows}
              change={(next) => onChange(next, field.name)}
            />
          )}
          <Button
            size="small"
            onClick={() =>
              onChange([...rows, createDefaultChildRow(childDoc)], field.name)
            }
          >
            + Thêm dòng
          </Button>
          <details className="wb-filter-editor">
            <summary>Dán bảng từ Excel</summary>
            <div className="wb-filter-body">
              <p className="field-hint">
                Thứ tự cột: {editable.map((c) => c.label).join(" · ")}. Chỉ thêm
                dòng; kiểm tra trước khi lưu chứng từ.
              </p>
              <textarea
                className="control"
                aria-label="Dữ liệu bảng cần dán"
                rows={4}
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
              />
              {pasteError && <Alert type="error" content={pasteError} />}
              <Button
                size="small"
                disabled={!paste.trim()}
                onClick={appendClipboard}
              >
                Thêm các dòng đã dán
              </Button>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
