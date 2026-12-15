import type {FieldMetadata} from './types';

// ERP manifests carry the unit in the field label or suffix. Quantities, codes
// and other decimals must keep their own editors and precision.
export function moneyCurrency(field:Pick<FieldMetadata,'field_type'|'name'|'label'>) {
  if(field.field_type!=='decimal' && field.field_type!=='integer')return;
  const unit=field.name+' '+field.label;
  if(/(?:^|[\s(_])USD(?:$|[\s)])|\$/i.test(unit))return 'USD';
  if(/(?:^|[\s(_])(?:VND|VNĐ|đồng)(?:$|[\s)])|₫|\(đ\)/i.test(unit))return 'VND';
}

const places=new Map<string,number>();
export function minorDigits(currency:string) {
  const code=currency.trim().toUpperCase();
  if(!/^[A-Z]{3}$/.test(code))return 0;
  if(!places.has(code))places.set(code,new Intl.NumberFormat('vi-VN',{style:'currency',currency:code}).resolvedOptions().minimumFractionDigits??0);
  return places.get(code)!;
}

export function formatMoney(value:string,currency:string,editing=false) {
  if(!/^[+-]?\d+(?:\.\d*)?$/.test(value))return value;
  const [whole,fraction]=value.split('.');
  const grouped=whole.replace(/\B(?=(\d{3})+(?!\d))/g,'.');
  if(editing)return grouped+(fraction===undefined?'':','+fraction);
  // Pad USD cents, but never silently round a stored value.
  const digits=(fraction??'').replace(/0+$/,'').padEnd(minorDigits(currency),'0');
  return grouped+(digits?','+digits:'');
}

// Preview only. The raw document is still calculated and validated on the server.
export function previewProduct(a:unknown,b:unknown) {
  if(typeof a!=='string'||typeof b!=='string'||![a,b].every(s=>/^[+-]?\d{1,32}(?:\.\d{1,28})?$/.test(s)))return '';
  const scale=(a.split('.')[1]?.length??0)+(b.split('.')[1]?.length??0);
  const n=BigInt(a.replace('.',''))*BigInt(b.replace('.',''));
  const digits=String(n<0n?-n:n).padStart(scale+1,'0');
  return (n<0n?'-':'')+(scale?digits.slice(0,-scale)+'.'+digits.slice(-scale):digits);
}

export function previewFormula(left:unknown,right:unknown,op:string){
  if(op==='multiply')return previewProduct(left,right);
  if((op!=='add'&&op!=='subtract')||typeof left!=='string'||typeof right!=='string'||
      ![left,right].every(s=>/^[+-]?\d{1,70}(?:\.\d{1,56})?$/.test(s)))return '';
  const scale=Math.max(left.split('.')[1]?.length??0,right.split('.')[1]?.length??0);
  function exact(s:string){
    const [units,fraction='']=s.split('.');
    return BigInt(units+fraction.padEnd(scale,'0'));
  }
  const n=exact(left)+(op==='add'?exact(right):-exact(right));
  const digits=String(n<0n?-n:n).padStart(scale+1,'0');
  return (n<0n?'-':'')+(scale?digits.slice(0,-scale)+'.'+digits.slice(-scale):digits);
}

// Accept pasted Vietnamese display values and plain API decimals. For ambiguous
// single dots followed by three digits use the same grouping as the visible field.
export function parseMoney(text:string) {
  const s=text.trim().replace(/^(?:USD|VND|[$₫])\s*|\s*(?:USD|VND|[$₫])$/gi,'');
  if(/^[+-]?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(s))return s.replaceAll('.','').replace(',','.');
  if(/^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/.test(s))return s.replaceAll(',','');
  return s.replace(',','.');
}
