import type {ComponentProps} from 'react';
import {LookupField} from './LookupField';
import {currencies,stockUnits} from '../referenceData';

type Props=Omit<ComponentProps<typeof LookupField>,'options'|'placeholder'>;
export function CurrencyField({onChange,...props}:Props) {
  return <LookupField {...props} placeholder="Tìm tiền tệ…" options={currencies} allowText
    onChange={text=>{
      const code=currencies.find(c=>c.value===text.trim().toUpperCase())?.value??'';
      if(code!==props.value)onChange(code);
    }}/>;
}
export function UnitField(props:Props) {
  return <LookupField {...props} placeholder="Chọn hoặc nhập đơn vị…" options={stockUnits} allowText/>;
}
