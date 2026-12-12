import React from "react";
import { Button } from "@arco-design/web-react";
import type { FieldCondition, FieldMetadata } from "../types";
import { filterValue } from "../dataQuery";
import { fieldInputValue, fieldPayload } from "../fieldValues";
const names: Record<FieldCondition["op"], string> = {
  eq: "Bằng",
  ne: "Khác",
  gt: "Lớn hơn",
  gte: "Từ",
  lt: "Nhỏ hơn",
  lte: "Đến",
  in: "Một trong",
  not_in: "Không thuộc",
  is_set: "Có giá trị",
  is_not_set: "Để trống",
};
const ordered = ["gt", "gte", "lt", "lte"];
const orderedTypes = ["integer", "decimal", "date", "datetime", "time"];
export function ConditionEditor({
  fields,
  value = [],
  onChange,
  disabled = false,
}: {
  fields: FieldMetadata[];
  value?: FieldCondition[];
  onChange: (value: FieldCondition[]) => void;
  disabled?: boolean;
}) {
  const eligible = fields.filter(
    (field) => !["table", "json", "geolocation"].includes(field.field_type),
  );
  function patch(index: number, update: Partial<FieldCondition>) {
    onChange(
      value.map((row, i) => (i === index ? { ...row, ...update } : row)),
    );
  }
  function parse(text: string, row: FieldCondition) {
    const field = eligible.find((item) => item.name === row.field);
    try {
      const parsed = filterValue(
        text,
        field,
        ["in", "not_in"].includes(row.op) ? "in" : "eq",
      );
      if (field?.field_type === "datetime")
        return Array.isArray(parsed)
          ? parsed.map((item) => fieldPayload(field, String(item)))
          : fieldPayload(field, String(parsed));
      return parsed;
    } catch {
      return text;
    }
  }
  return (
    <div className="wb-conditions">
      <span className="field-hint">
        {value.length ? "Tất cả điều kiện phải đúng." : "Không có điều kiện."}
      </span>
      {value.map((row, index) => {
        const field = eligible.find((item) => item.name === row.field);
        const multiple = ["in", "not_in"].includes(row.op);
        const noValue = ["is_set", "is_not_set"].includes(row.op);
        const type =
          !multiple && field?.field_type === "datetime"
            ? "datetime-local"
            : !multiple && ["date", "time"].includes(field?.field_type ?? "")
              ? field!.field_type
              : "text";
        return (
          <div className="wb-filter-row" key={index}>
            <select
              className="control"
              aria-label={"Trường điều kiện " + (index + 1)}
              disabled={disabled}
              value={row.field}
              onChange={(e) =>
                patch(index, {
                  field: e.target.value,
                  op: "eq",
                  value: undefined,
                })
              }
            >
              <option value="">Chọn trường</option>
              {eligible.map((item) => (
                <option key={item.name} value={item.name}>
                  {item.label}
                </option>
              ))}
            </select>
            <select
              className="control"
              aria-label={"Phép so sánh " + (index + 1)}
              disabled={disabled}
              value={row.op}
              onChange={(e) => {
                const op = e.target.value as FieldCondition["op"];
                const nextValue = ["is_set", "is_not_set"].includes(op)
                  ? undefined
                  : ["in", "not_in"].includes(op)
                    ? row.value === undefined
                      ? undefined
                      : Array.isArray(row.value)
                        ? row.value
                        : [row.value]
                    : Array.isArray(row.value)
                      ? row.value[0]
                      : row.value;
                patch(index, { op, value: nextValue });
              }}
            >
              {Object.entries(names)
                .filter(
                  ([op]) =>
                    !ordered.includes(op) ||
                    orderedTypes.includes(field?.field_type ?? ""),
                )
                .map(([op, label]) => (
                  <option key={op} value={op}>
                    {label}
                  </option>
                ))}
            </select>
            {!noValue &&
              (field?.field_type === "boolean" && !multiple ? (
                <select
                  className="control"
                  disabled={disabled}
                  aria-label={"Giá trị điều kiện " + (index + 1)}
                  value={String(row.value ?? "")}
                  onChange={(e) =>
                    patch(index, {
                      value:
                        e.target.value === ""
                          ? undefined
                          : e.target.value === "true",
                    })
                  }
                >
                  <option value="">Chọn</option>
                  <option value="true">Có</option>
                  <option value="false">Không</option>
                </select>
              ) : (
                <input
                  className="control"
                  type={type}
                  step={
                    type === "datetime-local"
                      ? "0.001"
                      : type === "time"
                        ? "1"
                        : undefined
                  }
                  disabled={disabled}
                  aria-label={"Giá trị điều kiện " + (index + 1)}
                  value={
                    Array.isArray(row.value)
                      ? row.value.join(", ")
                      : type === "datetime-local" && field
                        ? fieldInputValue(field, row.value)
                        : String(row.value ?? "")
                  }
                  placeholder={
                    multiple ? "Các giá trị cách nhau bằng dấu phẩy" : "Giá trị"
                  }
                  onChange={(e) =>
                    patch(index, { value: parse(e.target.value, row) })
                  }
                />
              ))}
            {!disabled && (
              <Button
                size="mini"
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                Xóa
              </Button>
            )}
          </div>
        );
      })}
      {!disabled && (
        <Button
          size="mini"
          disabled={!eligible.length || value.length >= 20}
          onClick={() =>
            onChange([
              ...value,
              { field: eligible[0]?.name ?? "", op: "eq", value: "" },
            ])
          }
        >
          + Điều kiện
        </Button>
      )}
    </div>
  );
}
