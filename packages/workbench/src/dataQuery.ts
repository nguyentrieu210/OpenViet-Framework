import type { FieldMetadata } from "./types";

export type FilterOperator =
  | "eq"
  | "ne"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "starts_with"
  | "in"
  | "is_null"
  | "is_not_null";
export interface DataFilter {
  field: string;
  op: FilterOperator;
  value?: unknown;
}
export interface ListQuery {
  q: string;
  status: string;
  sort_by: string;
  sort_dir: "asc" | "desc";
  limit: number;
  offset: number;
  filters: DataFilter[];
}
export interface ReportAggregate {
  field?: string;
  op: "count" | "sum" | "avg" | "min" | "max";
  alias?: string;
}
export const DEFAULT_LIST_QUERY: ListQuery = {
  q: "",
  status: "all",
  sort_by: "updated_at",
  sort_dir: "desc",
  limit: 25,
  offset: 0,
  filters: [],
};

export function queryParams(query: ListQuery): URLSearchParams {
  const params = new URLSearchParams({
    limit: String(query.limit),
    offset: String(query.offset),
    sort_by: query.sort_by,
    sort_dir: query.sort_dir,
  });
  if (query.q.trim()) params.set("q", query.q.trim());
  if (query.status !== "all") params.set("status", query.status);
  if (query.filters.length)
    params.set("filters", JSON.stringify(query.filters));
  return params;
}
export function normalizeListQuery(raw: unknown): ListQuery {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return { ...DEFAULT_LIST_QUERY };
  const value = raw as Partial<ListQuery>;
  return {
    q: typeof value.q === "string" ? value.q.slice(0, 200) : "",
    status: ["all", "draft", "submitted", "cancelled"].includes(
      value.status ?? "",
    )
      ? value.status!
      : "all",
    sort_by:
      typeof value.sort_by === "string" &&
      /^(?:data\.)?[A-Za-z_][A-Za-z0-9_]*$/.test(value.sort_by)
        ? value.sort_by
        : "updated_at",
    sort_dir: value.sort_dir === "asc" ? "asc" : "desc",
    limit: [10, 25, 50, 100].includes(value.limit ?? 0) ? value.limit! : 25,
    offset:
      typeof value.offset === "number" &&
      Number.isSafeInteger(value.offset) &&
      value.offset >= 0
        ? value.offset
        : 0,
    filters: Array.isArray(value.filters)
      ? value.filters
          .filter(
            (f) =>
              f &&
              typeof f.field === "string" &&
              [
                "eq",
                "ne",
                "gt",
                "gte",
                "lt",
                "lte",
                "contains",
                "starts_with",
                "in",
                "is_null",
                "is_not_null",
              ].includes(f.op),
          )
          .slice(0, 20)
      : [],
  };
}
export function readListQuery(key: string): ListQuery {
  try {
    return normalizeListQuery(JSON.parse(localStorage.getItem(key) ?? "null"));
  } catch {
    return { ...DEFAULT_LIST_QUERY };
  }
}
export function filterValue(
  text: string,
  field: FieldMetadata | undefined,
  op: FilterOperator,
): unknown {
  if (op === "is_null" || op === "is_not_null") return undefined;
  const parse = (value: string): unknown => {
    if (field?.field_type === "boolean") {
      if (!["true", "false"].includes(value.trim()))
        throw new Error("Giá trị Có/Không phải là true hoặc false.");
      return value.trim() === "true";
    }
    if (field?.field_type === "integer") {
      if (
        !/^[+-]?\d+$/.test(value.trim()) ||
        !Number.isSafeInteger(Number(value))
      )
        throw new Error("Số nguyên không hợp lệ.");
      return Number(value);
    }
    if (
      field?.field_type === "decimal" &&
      !/^[+-]?\d+(?:\.\d+)?$/.test(value.trim())
    )
      throw new Error("Số thập phân không hợp lệ.");
    return value;
  };
  return op === "in"
    ? text.split(",").map((v) => parse(v.trim()))
    : parse(text);
}
export function displayValue(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "boolean") return value ? "Có" : "Không";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
export function csvCell(raw: unknown, type = "text"): string {
  let value = raw == null ? "" : displayValue(raw);
  const numeric =
    ["integer", "decimal"].includes(type) && /^[+-]?\d+(?:\.\d+)?$/.test(value);
  if (!numeric && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value))
    value = "'" + value;
  return '"' + value.replace(/"/g, '""') + '"';
}
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function responseJson<T>(response: Response): Promise<T> {
  const body = response.status === 204 ? undefined : await response.json();
  if (!response.ok)
    throw new Error(body?.message || body?.error || "HTTP " + response.status);
  return body as T;
}

const RECORD_COLUMNS = new Set([
  "id",
  "doc_no",
  "status",
  "workflow_state",
  "version",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
  "submitted_at",
  "cancelled_at",
]);
export function queryFieldName(name: string): string {
  return RECORD_COLUMNS.has(name) ? "data." + name : name;
}
export function metadataFieldName(name: string): string {
  return name.startsWith("data.") ? name.slice(5) : name;
}
