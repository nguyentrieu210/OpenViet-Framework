import { principalRoles, principalHasRole } from "../../roles";
import { fieldInputValue, fieldPayload } from "../../fieldValues";
import type { MetadataRegistry } from "../../registries";
import type {
  DocTypePermissionRule,
  DocumentRecord,
  DocumentState,
  FieldMetadata,
  PrincipalInfo,
  RegisteredDocType,
} from "../../types";
import {
  childRowsToPayload,
  createSampleChildRow,
  type ChildRowValues,
} from "../ChildTableEditor";

export type FormFieldValue = string | boolean | ChildRowValues[];
export type FormValues = Record<string, FormFieldValue>;

export interface FieldSection {
  title: string;
  fields: FieldMetadata[];
}

export function newIdempotencyKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `ovf-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function buildInitialValues(doc: RegisteredDocType): FormValues {
  const values: FormValues = {};
  for (const field of doc.fields) {
    if (field.field_type === "table") {
      values[field.name] = [];
    } else if (field.field_type === "boolean") {
      values[field.name] =
        typeof field.default === "boolean" ? field.default : false;
    } else if (field.default !== undefined && field.default !== null) {
      values[field.name] = fieldInputValue(field, field.default);
    } else {
      values[field.name] = "";
    }
  }
  return values;
}

export function recordToFormValues(
  doc: RegisteredDocType,
  record: DocumentRecord,
  metadata: MetadataRegistry,
): FormValues {
  const values = buildInitialValues(doc);
  for (const field of doc.fields) {
    const raw = record.data[field.name];
    if (field.field_type === "table") {
      const childDoc = field.child_doctype
        ? metadata.resolveLinkTarget(doc.app, field.child_doctype)
        : undefined;
      if (Array.isArray(raw) && childDoc) {
        values[field.name] = raw.map((item) => {
          const obj = (item && typeof item === "object" ? item : {}) as Record<
            string,
            unknown
          >;
          const row: ChildRowValues = {};
          for (const col of childDoc.fields) {
            const cell = obj[col.name];
            if (col.field_type === "boolean") {
              row[col.name] = typeof cell === "boolean" ? cell : false;
            } else if (cell !== undefined && cell !== null) {
              row[col.name] = fieldInputValue(col, cell);
            } else {
              row[col.name] = "";
            }
          }
          return row;
        });
      } else {
        values[field.name] = [];
      }
    } else if (field.field_type === "boolean") {
      values[field.name] = typeof raw === "boolean" ? raw : false;
    } else if (raw !== undefined && raw !== null) {
      values[field.name] = fieldInputValue(field, raw);
    } else {
      values[field.name] = "";
    }
  }
  return values;
}

export function buildSampleValues(
  doc: RegisteredDocType,
  metadata: MetadataRegistry,
): FormValues {
  const values = buildInitialValues(doc);
  for (const field of doc.fields) {
    if (field.read_only && values[field.name] !== "") continue;
    switch (field.field_type) {
      case "table": {
        const childDoc = field.child_doctype
          ? metadata.resolveLinkTarget(doc.app, field.child_doctype)
          : undefined;
        values[field.name] = childDoc ? [createSampleChildRow(childDoc)] : [];
        break;
      }
      case "boolean":
        values[field.name] =
          typeof field.default === "boolean" ? field.default : true;
        break;
      case "integer":
        values[field.name] =
          field.default !== undefined
            ? fieldInputValue(field, field.default)
            : "3";
        break;
      case "decimal":
        values[field.name] =
          field.scale && field.scale > 0 ? "250000.50" : "2500000";
        break;
      case "date":
        values[field.name] = "2026-12-08";
        break;
      case "datetime":
        values[field.name] = fieldInputValue(field, new Date().toISOString());
        break;
      case "time":
        values[field.name] = "08:00";
        break;
      case "email":
        values[field.name] = "user@example.com";
        break;
      case "url":
        values[field.name] = "https://example.com";
        break;
      case "phone":
        values[field.name] = "+84900000000";
        break;
      case "color":
        values[field.name] = "#1677ff";
        break;
      case "json":
        values[field.name] = "{}";
        break;
      case "geolocation":
        values[field.name] = '{"lat":10.8,"lon":106.7}';
        break;
      case "rich_text":
        values[field.name] = "# Nội dung";
        break;
      case "select":
        values[field.name] = field.options?.[0] ?? "";
        break;
      case "link":
        values[field.name] =
          `${(field.target_doctype ?? "DOC").toUpperCase()}-001`;
        break;
      case "textarea":
        values[field.name] = `Nội dung mẫu cho ${field.label.toLowerCase()}.`;
        break;
      case "text":
        if (!values[field.name]) {
          values[field.name] = field.name.includes("code")
            ? `${doc.name.slice(0, 3).toUpperCase()}-001`
            : `${field.label} mẫu`;
        }
        break;
    }
  }
  return values;
}

export function toPayload(
  doc: RegisteredDocType,
  values: FormValues,
  metadata: MetadataRegistry,
  hiddenFields: Set<string>,
  existing?: DocumentRecord | null,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const field of doc.fields) {
    if (hiddenFields.has(field.name)) continue;
    const raw = values[field.name];
    if (field.field_type === "table") {
      const childDoc = field.child_doctype
        ? metadata.resolveLinkTarget(doc.app, field.child_doctype)
        : undefined;
      const rows = Array.isArray(raw) ? raw : [];
      if (
        rows.length > 0 ||
        field.required ||
        existing?.data[field.name] !== undefined
      ) {
        payload[field.name] = childDoc
          ? childRowsToPayload(childDoc, rows)
          : rows;
      }
      continue;
    }
    if (field.field_type === "boolean") {
      if (existing?.data[field.name] === Boolean(raw)) continue;
      payload[field.name] = Boolean(raw);
      continue;
    }
    const text = typeof raw === "string" ? raw : "";
    // Preserve untouched server values, including timestamp fractions and offset spelling.
    if (existing && text === fieldInputValue(field, existing.data[field.name]))
      continue;
    if (text === "") {
      // PATCH merges omitted fields to protect permission-masked data. A user clear
      // must therefore be explicit; new records still omit blanks for defaults.
      if (
        existing?.data[field.name] !== undefined &&
        existing.data[field.name] !== null
      )
        payload[field.name] = null;
      continue;
    }
    payload[field.name] = fieldPayload(field, text);
  }
  return payload;
}

export function groupFieldsBySection(fields: FieldMetadata[]): FieldSection[] {
  const sections: FieldSection[] = [];
  const byTitle = new Map<string, FieldSection>();

  for (const field of fields) {
    const title = field.section?.trim() || "Thông tin chung";
    let group = byTitle.get(title);
    if (!group) {
      group = { title, fields: [] };
      byTitle.set(title, group);
      sections.push(group);
    }
    group.fields.push(field);
  }
  return sections;
}

export function statusTagColor(status: DocumentState): string {
  if (status === "submitted") return "green";
  if (status === "cancelled") return "red";
  return "orange";
}

export function computeFieldPermissions(
  app: string,
  name: string,
  permissions: DocTypePermissionRule[],
  principal: PrincipalInfo | null,
): { hiddenFields: Set<string>; readonlyFields: Set<string> } {
  const empty = {
    hiddenFields: new Set<string>(),
    readonlyFields: new Set<string>(),
  };
  if (!principal || principalHasRole(principal, "admin")) return empty;
  const matched = permissions.filter(
    (p) =>
      p.app === app &&
      p.doctype === name &&
      principalRoles(principal).includes(p.role),
  );
  if (matched.length === 0) return empty;
  const readable = matched.filter(rule => rule.allow_read);
  const relevant = readable.length ? readable : matched;
  const hidden = new Set(relevant[0].hidden_fields);
  const readonly = new Set(relevant[0].readonly_fields);
  if (relevant.some(rule => rule.owner_only) && relevant.some(rule => !rule.owner_only)) {
    return {
      hiddenFields: new Set(relevant.flatMap(rule => rule.hidden_fields)),
      readonlyFields: new Set(relevant.flatMap(rule => rule.readonly_fields)),
    };
  }
  for (const rule of relevant.slice(1)) {
    const nextHidden = new Set(rule.hidden_fields);
    for (const f of [...hidden]) {
      if (!nextHidden.has(f)) hidden.delete(f);
    }
    const nextReadonly = new Set(rule.readonly_fields);
    for (const f of [...readonly]) {
      if (!nextReadonly.has(f)) readonly.delete(f);
    }
  }
  return { hiddenFields: hidden, readonlyFields: readonly };
}
