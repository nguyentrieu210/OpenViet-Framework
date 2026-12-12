import type { FieldCondition, FieldMetadata } from "./types";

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
function decimal(
  text: unknown,
): { negative: boolean; whole: string; fraction: string } | null {
  if (typeof text !== "string" || !/^[+-]?\d+(?:\.\d+)?$/.test(text))
    return null;
  const [wholeRaw, fractionRaw = ""] = text.replace(/^[+-]/, "").split(".");
  const whole = wholeRaw.replace(/^0+/, ""),
    fraction = fractionRaw.replace(/0+$/, "");
  return {
    negative: text.startsWith("-") && Boolean(whole || fraction),
    whole,
    fraction,
  };
}
function decimalOrder(left: unknown, right: unknown): number | null {
  const a = decimal(left),
    b = decimal(right);
  if (!a || !b) return null;
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const size = Math.max(a.fraction.length, b.fraction.length);
  const result =
    order(a.whole.length, b.whole.length) ||
    order(a.whole, b.whole) ||
    order(a.fraction.padEnd(size, "0"), b.fraction.padEnd(size, "0"));
  return a.negative ? -result : result;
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
