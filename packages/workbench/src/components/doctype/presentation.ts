import type {DocTypePermissionRule, FieldMetadata, FieldType, PrincipalInfo, RegisteredDocType} from '../../types';
import {principalHasRole} from '../../roles';
import {moneyCurrency,formatMoney} from '../../money';
import {displayValue} from '../../dataQuery';

// Metadata selects a known renderer. Data and option values never become executable UI.
type Descriptor={
  editor:'input'|'multiline'|'check'|'combobox'|'link'|'attachment'|'children';
  type?:'text'|'tel'|'date'|'datetime-local'|'time'|'email'|'url'|'color';
  numeric?:boolean;
  wide?:boolean;
  unsortable?:boolean;
};
export const widgets:Record<FieldType,Descriptor>={
  text:{editor:'input'},textarea:{editor:'multiline',wide:true},
  integer:{editor:'input',numeric:true},decimal:{editor:'input',numeric:true},
  boolean:{editor:'check'}, date:{editor:'input',type:'date'},
  datetime:{editor:'input',type:'datetime-local'}, time:{editor:'input',type:'time'},
  email:{editor:'input',type:'email'},url:{editor:'input',type:'url'},
  phone:{editor:'input',type:'tel'},color:{editor:'input',type:'color'},
  json:{editor:'multiline',wide:true,unsortable:true},
  rich_text:{editor:'multiline',wide:true},geolocation:{editor:'multiline',wide:true,unsortable:true},
  attach:{editor:'attachment'},image:{editor:'attachment'},
  select:{editor:'combobox'},link:{editor:'link'},table:{editor:'children',wide:true,unsortable:true},
};
export function widget(field:FieldMetadata){return widgets[field.field_type]??widgets.text;}
export function canCreate(doc:RegisteredDocType,principal:PrincipalInfo|null,permissions:DocTypePermissionRule[]){
  if(doc.is_child||!principal)return false;
  if(principalHasRole(principal,'admin'))return true;
  const rules=permissions.filter(r=>r.app===doc.app&&r.doctype===doc.name&&principalHasRole(principal,r.role));
  return principalHasRole(principal,'editor')&&(!rules.length||rules.some(r=>r.allow_create));
}
const localized = new Map(Object.entries({
  open:'Đang mở',in_progress:'Đang thực hiện',done:'Hoàn thành',cancelled:'Đã hủy',
  high:'Cao',normal:'Bình thường',urgent:'Khẩn cấp',service:'Dịch vụ',hardware:'Phần cứng',software:'Phần mềm',other:'Khác'
}));
export function optionLabel(app:string,option:string){
  return app==='demo'?localized.get(option)??option:option;
}
export function cellLabel(app:string,field:FieldMetadata,value:unknown){
  if(value===null||value===undefined||value==='')return '—';
  const currency=moneyCurrency(field);
  if(currency)return formatMoney(String(value),currency);
  if(field.field_type==='boolean'&&typeof value==='boolean')return value?'Có':'Không';
  if(typeof value==='string'){
    if(field.field_type==='select')return optionLabel(app,value);
    if(field.field_type==='date'&&/^\d{4}-\d{2}-\d{2}$/.test(value))return value.split('-').reverse().join('/');
    if(field.field_type==='datetime'&&Number.isFinite(Date.parse(value)))return new Date(value).toLocaleString('vi-VN');
  }
  return displayValue(value);
}
export const stateNames={draft:'Nháp',submitted:'Đã duyệt',cancelled:'Đã hủy'};
