import { IconApps, IconCheckSquare, IconEdit, IconFile, IconSafe } from '@arco-design/web-react/icon';
import type { RegisteredDocType } from '../types';

export function modulePresentation(doc: RegisteredDocType) {
  const summary=doc.description;
  const has=(...types:string[])=>doc.fields.some(field=>types.includes(field.field_type));
  if (doc.workflow || doc.is_submittable) return {icon:IconSafe,tone:'teal',summary};
  if (has('date','datetime','time')) return {icon:IconCheckSquare,tone:'blue',summary};
  if (has('rich_text','textarea')) return {icon:IconEdit,tone:'amber',summary};
  if (doc.fields.some(field=>field.unique)) return {icon:IconApps,tone:'violet',summary};
  return {icon:IconFile,tone:'blue',summary};
}
