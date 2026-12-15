import {useLayoutEffect,useRef,useState} from 'react';
import {Button} from '@arco-design/web-react';
import {IconClose} from '@arco-design/web-react/icon';
import {downloadBlob} from '@openviet-framework/workbench';
import type {LocalFeature} from '@openviet-framework/workbench/gis/map';
import {compile,plan,summarize,type Patch} from './fieldMath';
import './processing.css';
import './fieldSheet.css';

type Props={
  rows:LocalFeature[]; layerName:string; fields:string[]; scope:string;
  valid:(field:string)=>boolean; cell:(v:unknown)=>string;
  apply:(field:string,patch:Patch)=>boolean; close:()=>void;
};
type Preview={patch?:Patch;head:string[];body:unknown[][]};
export function FieldSheet({rows,layerName,fields,scope,valid,cell,apply,close}:Props){
  const popup=useRef<HTMLDialogElement>(null);
  const [method,setMethod]=useState('calc');
  const [value,setValue]=useState('');
  const [field,setField]=useState('');
  const [group,setGroup]=useState('');
  const [precision,setPrecision]=useState('6');
  const [preview,show]=useState<Preview>();
  const [error,fail]=useState('');
  const stats=method==='stats',calc=method==='calc'||method==='exact';
  const options=fields.map(f=><option key={f} value={f}>{f}</option>);
  useLayoutEffect(()=>{
    const el=popup.current!;
    el.showModal();return ()=>el.close();
  },[]);
  function reset(){show(undefined);fail('')}
  function run(){
    reset();
    try{
      if(stats){
        const groups=summarize(rows,field,group);
        show(field?{head:['Nhóm','Số dòng','Thiếu','Tổng','Trung bình','Nhỏ nhất','Lớn nhất'],
          body:groups.map(g=>[g.name,g.count,g.missing,g.sum,g.mean,g.min,g.max])}:
          {head:['Nhóm','Số dòng'],body:groups.map(g=>[g.name,g.count])});
        return;
      }
      if(!valid(field))throw Error('Chọn hoặc nhập tên trường hợp lệ.');
      const compute=calc?compile(value):undefined;
      const patch=plan(rows,field,row=>{
        if(compute){
          const result=compute(row,Number(precision));
          if(method==='exact')return result;
          const n=Number(result);
          if(String(n)!==result)throw Error('Chọn kiểu thập phân dạng chữ để giữ độ chính xác.');
          return n;
        }
        if(method==='copy'){
          if(!value||!Object.hasOwn(row.properties,value))throw Error('Thiếu trường nguồn.');
          const data=row.properties[value];
          if(data===null||typeof data==='number'||typeof data==='string'||typeof data==='boolean')return data;
          throw Error('Không sao chép được dữ liệu lồng nhau.');
        }
        if(method==='clear')return null;
        if(method==='boolean')return value==='true';
        return value;
      });
      if(!patch.size)throw Error('Không có giá trị nào thay đổi.');
      show({patch,head:['Mã dòng','Giá trị cũ','Giá trị mới'],body:rows.filter(r=>patch.has(r.id))
        .map(row=>[row.id,Object.hasOwn(row.properties,field)?row.properties[field]:undefined,patch.get(row.id)])});
    }catch(e){fail(e instanceof Error?e.message:'Chưa thể tính.')}
  }
  function exportStats(){
    if(!preview||!stats)return;
    const csv=[preview.head,...preview.body].map(row=>row.map(cell).join(',')).join('\r\n');
    downloadBlob(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}),'thong-ke.csv');
  }
  function change(){
    if(preview?.patch&&apply(field,preview.patch))close();
    else fail('Không thể áp dụng. Kiểm tra dung lượng và chọn lại các dòng.');
  }
  return <dialog ref={popup} className="ov-gis-process gis-fields" aria-label="Xử lý thuộc tính"
    onCancel={e=>{e.preventDefault();close()}} onKeyDown={e=>e.stopPropagation()}>
    <form onSubmit={e=>{e.preventDefault();run()}} onChange={reset}>
      <header><strong>Xử lý thuộc tính</strong>
        <Button htmlType="button" type="text" icon={<IconClose/>} aria-label="Đóng xử lý thuộc tính" onClick={close}/>
      </header>
      <fieldset>
        <p>{layerName} · {scope} · {rows.length.toLocaleString('vi-VN')} dòng</p>
        <label>Thao tác<select aria-label="Thao tác thuộc tính" value={method} onChange={e=>{
          setMethod(e.target.value);setValue('');setField('');setGroup('');
        }}>
          <option value="calc">Tính trường số</option>
          <option value="exact">Thập phân dạng chữ</option>
          <option value="text">Gán văn bản</option>
          <option value="boolean">Gán đúng hoặc sai</option>
          <option value="clear">Đặt thành NULL</option>
          <option value="copy">Sao chép trường</option>
          <option value="stats">Thống kê nhóm</option>
        </select></label>
        {stats?<><label>Trường số<select aria-label="Trường số" value={field} onChange={e=>setField(e.target.value)}>
          <option value="">Chỉ đếm dòng</option>{options}</select></label>
          <label className="gp-full">Nhóm theo<select aria-label="Nhóm theo" value={group} onChange={e=>setGroup(e.target.value)}>
            <option value="">Toàn bộ</option>{options}</select></label></>:
          <><label>Trường đích<input aria-label="Trường đích" list="gis-destination" maxLength={64} placeholder="Chọn hoặc tạo mới"
            value={field} onChange={e=>setField(e.target.value)}/></label>
          <datalist id="gis-destination">{options}</datalist>
          {calc?<><label>Chèn trường<select aria-label="Chèn trường" value="" onChange={e=>setValue(value+'['+e.target.value+']')}>
            <option value="" disabled>Chọn trường…</option>{options}</select></label>
            <label>Số lẻ tối đa<select aria-label="Số lẻ tối đa" value={precision} onChange={e=>setPrecision(e.target.value)}>
              {[0,1,2,3,4,6,8,12,18].map(n=><option key={n}>{n}</option>)}</select></label>
            <label className="gp-full">Công thức<input aria-label="Công thức" placeholder="[Diện tích] / 10000"
              maxLength={512} value={value} onChange={e=>setValue(e.target.value)}/></label>
            <p>Dùng + - * / và ngoặc. Kết quả làm tròn ở bước cuối.</p></>:
            method==='boolean'?<label>Giá trị<select value={value||'false'} onChange={e=>setValue(e.target.value)}>
              <option value="true">Đúng</option><option value="false">Sai</option></select></label>:
            method==='copy'?<label>Trường nguồn<select value={value} onChange={e=>setValue(e.target.value)}>
              <option value="">Chọn trường…</option>{options}</select></label>:
            method==='text'&&<label className="gp-full">Giá trị<input maxLength={4096} value={value} onChange={e=>setValue(e.target.value)}/></label>}
          </>}
        {error&&<div role="alert">{error}</div>}
        {preview&&<div className="gp-full gis-preview">
          <table><thead><tr>{preview.head.map(h=><th key={h}>{h}</th>)}</tr></thead>
            <tbody>{preview.body.slice(0,100).map((r,i)=><tr key={i}>
              {r.map((v,j)=><td key={j}>{v===undefined?'—':v===null?'NULL':typeof v==='string'&&!stats&&j!==0?JSON.stringify(v):String(v)}</td>)}
            </tr>)}</tbody></table></div>}
        {preview&&preview.body.length>100&&<p>Đang xem 100 trong {preview.body.length} dòng kết quả.</p>}
      </fieldset>
      <footer>
        <Button htmlType="button" onClick={close}>Đóng</Button>
        {preview?stats?<Button type="primary" htmlType="button" onClick={exportStats}>Xuất thống kê CSV</Button>:
          <Button type="primary" htmlType="button" onClick={change}>Áp dụng {preview.patch?.size} dòng</Button>:
          <Button type="primary" htmlType="submit">{stats?'Thống kê':'Xem trước'}</Button>}
      </footer>
    </form>
  </dialog>;
}
