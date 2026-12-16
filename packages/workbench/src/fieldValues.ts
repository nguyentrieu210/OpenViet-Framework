import { wasm } from "./decimal.generated.js";
import type { FieldCondition, FieldMetadata, RegisteredDocType } from "./types";

export function resolveField(field:FieldMetadata, data:Record<string,unknown>, fields:FieldMetadata[]):FieldMetadata {
  const dynamic=field.target_doctype?.startsWith("@");
  return {
    ...field,
    ...(dynamic ? {target_doctype:String(data[field.target_doctype!.slice(1)]??""),dynamic_link:true}:{}),
    required:field.required || conditionsMatch(field.required_when,data,fields),
  };
}

// Preserve exact server instants while users edit other cells, even after a row moves.
// A symbol survives object spread but is never emitted as a column or serialized.
const originals=Symbol('timestamps');
export type ChildRowValues = Record<string, string | boolean> & {[originals]?:Record<string,string>};
export function childRowValues(doc:RegisteredDocType,data:Record<string,unknown>):ChildRowValues {
  const row:ChildRowValues={};
  for(const f of doc.fields){
    const value=data[f.name];
    row[f.name]=f.field_type==='boolean'?value===true:fieldInputValue(f,value);
    if(f.field_type==='datetime'&&typeof value==='string')(row[originals]??={})[f.name]=value;
  }
  return row;
}
export function childRowsToPayload(doc: RegisteredDocType, rows: ChildRowValues[]) {
  return rows.map(row=>{
    const result:Record<string,unknown>={};
    for(const f of doc.fields){
      const value=row[f.name];
      if(f.field_type==='boolean')result[f.name]=Boolean(value);
      else if(typeof value==='string'&&value!==''){
        const original=row[originals]?.[f.name];
        result[f.name]=original && value===fieldInputValue(f,original)?original:fieldPayload(f,value);
      }
    }
    return result;
  });
}

export function fieldInputValue(field: FieldMetadata, value: unknown): string {
  if (value == null) return "";
  if (field.field_type === "datetime" && typeof value === "string") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
      return local.toISOString().slice(0, 23);
    }
  }
  return typeof value === "object"
    ? JSON.stringify(value, null, 2)
    : String(value);
}
export function fieldPayload(field: FieldMetadata, text: string): unknown {
  if (["json", "geolocation"].includes(field.field_type)) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  if (field.field_type === "datetime") {
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? text : date.toISOString();
  }
  if (field.field_type === "integer") {
    const value = Number(text);
    return /^[+-]?\d+$/.test(text.trim()) && Number.isSafeInteger(value)
      ? value
      : text;
  }
  return text;
}
function order<T extends string | number | bigint>(left: T, right: T): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
type DecimalKernel = {
  memory: WebAssembly.Memory;
  input(): number;
  compare(leftLength: number, rightLength: number): number;
};

let kernel: DecimalKernel | undefined;
function decimalOrder(left: unknown, right: unknown): number | null {
  if (typeof left !== "string" || typeof right !== "string") return null;
  const capacity = 40;
  if (left.length > capacity || right.length > capacity) return null;
  if (!kernel) {
    const bytes = Uint8Array.from(atob(wasm), c => c.charCodeAt(0));
    kernel = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as DecimalKernel;
  }
  const input = new Uint8Array(kernel.memory.buffer, kernel.input(), capacity * 2);
  const encoder = new TextEncoder();
  const a = encoder.encodeInto(left, input.subarray(0, capacity));
  const b = encoder.encodeInto(right, input.subarray(capacity));
  if (a.read !== left.length || b.read !== right.length) return null;
  const result = kernel.compare(a.written, b.written);
  return result === 2 ? null : result;
}
function datetimeNanos(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const parsed =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (!parsed) return null;
  const millis = Date.parse(parsed[1] + parsed[3]);
  return Number.isFinite(millis)
    ? BigInt(millis) * 1000000n + BigInt((parsed[2] ?? "").padEnd(9, "0"))
    : null;
}
function timeSeconds(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const parsed = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!parsed) return null;
  const [h, m, s] = [
    Number(parsed[1]),
    Number(parsed[2]),
    Number(parsed[3] ?? 0),
  ];
  return h < 24 && m < 60 && s < 60 ? h * 3600 + m * 60 + s : null;
}
function compare(
  field: FieldMetadata,
  left: unknown,
  right: unknown,
): number | null {
  if (field.field_type === "decimal") return decimalOrder(left, right);
  if (field.field_type === "integer")
    return typeof left === "number" &&
      typeof right === "number" &&
      Number.isSafeInteger(left) &&
      Number.isSafeInteger(right)
      ? order(left, right)
      : null;
  if (field.field_type === "datetime") {
    const a = datetimeNanos(left),
      b = datetimeNanos(right);
    return a !== null && b !== null ? order(a, b) : null;
  }
  if (field.field_type === "time") {
    const a = timeSeconds(left),
      b = timeSeconds(right);
    return a !== null && b !== null ? order(a, b) : null;
  }
  return typeof left === "string" && typeof right === "string"
    ? order(left, right)
    : null;
}
/** Presentation mirrors the backend's typed predicates; it never grants access. */
export function conditionsMatch(
  conditions: FieldCondition[] | undefined,
  values: Record<string, unknown>,
  fields: FieldMetadata[],
): boolean {
  if (!conditions?.length) return false;
  return conditions.every((condition) => {
    const field = fields.find((item) => item.name === condition.field);
    if (!field) return false;
    const current = values[condition.field];
    const set =
      current !== undefined &&
      current !== null &&
      (typeof current !== "string" || current.trim() !== "");
    if (condition.op === "is_set") return set;
    if (condition.op === "is_not_set") return !set;
    if (!set || condition.value === undefined) return false;
    const equal = (expected: unknown) =>
      ["decimal", "datetime", "time"].includes(field.field_type)
        ? compare(field, current, expected) === 0
        : current === expected;
    if (condition.op === "eq") return equal(condition.value);
    if (condition.op === "ne") return !equal(condition.value);
    if (condition.op === "in")
      return Array.isArray(condition.value) && condition.value.some(equal);
    if (condition.op === "not_in")
      return Array.isArray(condition.value) && !condition.value.some(equal);
    const compared = compare(field, current, condition.value);
    if (compared === null) return false;
    return condition.op === "gt"
      ? compared > 0
      : condition.op === "gte"
        ? compared >= 0
        : condition.op === "lt"
          ? compared < 0
          : compared <= 0;
  });
}
