import {useLayoutEffect,useRef,useState,type InputHTMLAttributes} from 'react';
import {formatMoney,parseMoney} from '../money';

type Props=Omit<InputHTMLAttributes<HTMLInputElement>,'type'|'onChange'|'value'> & {
  currency:string;value:string;onValue:(raw:string)=>void;
};

// Form state, dirty checks, validation and POST/PATCH all use the raw decimal.
export function MoneyInput({currency,value,onValue,...props}:Props) {
  const input=useRef<HTMLInputElement>(null);
  const caret=useRef<number|null>(null);
  const [editing,setEditing]=useState(false);
  const display=formatMoney(value,currency,editing);
  useLayoutEffect(()=>{
    if(editing)input.current?.select();
  },[editing]);
  useLayoutEffect(()=>{
    if(caret.current===null || !input.current)return;
    let pos=0,count=0;
    while(pos<display.length && count<caret.current)if(display[pos++]!=='.')count++;
    input.current.setSelectionRange(pos,pos);
    caret.current=null;
  });
  return <input {...props} ref={input} type="text" inputMode="decimal" value={display}
    placeholder={props.readOnly?'—':formatMoney('0',currency)}
    onFocus={()=>setEditing(!props.readOnly)}
    onBlur={()=>{caret.current=null;setEditing(false);}}
    onKeyDown={e=>{
      const el=e.currentTarget;
      const i=el.selectionStart??0;
      if(i!==el.selectionEnd)return;
      // Skip a group mark when deleting the adjacent digit.
      if(e.key==='Backspace' && display[i-1]==='.')el.setSelectionRange(i-2,i);
      if(e.key==='Delete' && display[i]==='.')el.setSelectionRange(i,i+2);
    }}
    onChange={e=>{
      const el=e.currentTarget;
      const text=el.value;
      const pos=el.selectionStart??text.length;
      const event=e.nativeEvent as InputEvent;
      let raw:string;
      if(event.inputType==='insertFromPaste' || (event.data?.length??0)>1 || event.inputType==='insertReplacementText'){
        raw=parseMoney(text);
        caret.current=raw.length;
      } else {
        const before=text.slice(0,pos);
        const dot=event.data==='.' && before.endsWith('.');
        const prefix=(dot?before.slice(0,-1):before).replaceAll('.','')+(dot?',':'');
        raw=(prefix+text.slice(pos).replaceAll('.','')).replace(',','.');
        caret.current=prefix.length;
      }
      if(!/^[+-]?(?:\d+(?:\.\d*)?)?$/.test(raw)){caret.current=null;return;}
      onValue(raw);
    }}/>;
}
