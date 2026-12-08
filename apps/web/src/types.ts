export type FieldType =
  | 'text'
  | 'textarea'
  | 'integer'
  | 'decimal'
  | 'boolean'
  | 'date'
  | 'select'
  | 'link';

export interface FieldMetadata {
  name: string;
  label: string;
  field_type: FieldType;
  required: boolean;
  description?: string;
  default?: unknown;
  read_only: boolean;
  in_list_view: boolean;
  section?: string;
  options?: string[];
  target_doctype?: string;
  scale?: number;
}

export interface DocTypeMetadata {
  name: string;
  label: string;
  version: number;
  description?: string;
  is_submittable: boolean;
  fields: FieldMetadata[];
}

export interface RegisteredDocType extends DocTypeMetadata {
  app: string;
}

export interface AppManifest {
  id: string;
  label: string;
  version: number;
  description?: string;
  dependencies: string[];
  doctypes: DocTypeMetadata[];
}

export interface HealthInfo {
  status: string;
  mode: string;
  platform: string;
  apps: number;
  doctypes: number;
}

export interface ValidationError {
  field?: string;
  code: string;
  message: string;
}

export interface ValidationResponse {
  valid: boolean;
  app: string;
  doctype: string;
  version: number;
  errors: ValidationError[];
}
