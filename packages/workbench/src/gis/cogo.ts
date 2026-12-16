import {decimal} from './sketchConstraints';
import type {XY} from './mapGeometry';

export type Operation='traverse'|'intersection'|'offset'|'snap';
export const labels:Record<Operation,string>={
  traverse:'Điểm cuối',intersection:'Giao điểm',offset:'Dịch song song',snap:'Bắt điểm'
};
export const guidance:Record<Operation,string>={
  traverse:'Góc phương vị tính từ hướng Bắc, theo chiều kim đồng hồ.',
  intersection:'Tính cả phần kéo dài của hai đoạn thẳng.',
  offset:'Nhìn từ A đến B. Số dương dịch sang phải, số âm dịch sang trái.',
  snap:'Ưu tiên đỉnh, sau đó đến trung điểm rồi hình chiếu trên đoạn.'
};
export type Values=Record<string,string>;
const bounded=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1e9;
export function body(op:Operation,fields:Values,segments:Values[]):Record<string,unknown>{
  function n(key:string,row=fields){
    const value=decimal(row[key]??'');
    if(!bounded(value))throw Error('Nhập đủ số từ −1.000.000.000 đến 1.000.000.000. Dùng dấu phẩy hoặc chấm cho phần thập phân.');
    return value;
  }
  const point=(key:string,row=fields):XY=>[n(key+'x',row),n(key+'y',row)];
  function line(a:string,b:string,row=fields){
    const start=point(a,row),end=point(b,row);
    if(Math.hypot(end[0]-start[0],end[1]-start[1])<1e-9)throw Error('Hai đầu đoạn phải khác nhau.');
    return [start,end];
  }
  switch(op){
    case 'traverse':{
      const origin=point('a'),distance=n('distance');
      if(distance<=0)throw Error('Khoảng cách phải lớn hơn 0.');
      return {origin,distance,azimuth_degrees:n('angle')};
    }
    case 'intersection':return {seg_a:line('a','b'),seg_b:line('c','d')};
    case 'offset':return {segment:line('a','b'),offset_distance:n('offset')};
    case 'snap':{
      const target=point('target'),tolerance=n('tolerance');
      if(tolerance<0)throw Error('Dung sai phải từ 0 trở lên.');
      if(!segments.length||segments.length>10000)throw Error('Cần từ 1 đến 10.000 đoạn.');
      return {target,tolerance,segments:segments.map(row=>line('a','b',row))};
    }
  }
}

type Preview={message:string;points:[string,XY][]};
export function readResult(op:Operation,raw:unknown):Preview{
  function ensure(ok:unknown):asserts ok{if(!ok)throw Error('Phản hồi COGO không hợp lệ.')}
  function xy(point:unknown):XY{
    ensure(Array.isArray(point)&&point.length===2&&point.every(bounded));
    return [point[0],point[1]];
  }
  ensure(raw&&typeof raw==='object');
  const v=raw as Record<string,unknown>;
  ensure(v.coordinate_reference==='unreferenced_planar_input'&&v.units==='input_coordinate_units'&&v.survey_grade===false&&v.published===false);
  switch(op){
    case 'traverse':
      ensure(v.operation==='traverse'&&bounded(v.distance)&&v.distance>0&&bounded(v.azimuth_degrees)&&v.azimuth_degrees>=0&&v.azimuth_degrees<360);
      return {message:'Phương vị '+v.azimuth_degrees+'° · Khoảng cách '+v.distance,points:[['Điểm cuối',xy(v.endpoint)],['Độ lệch',xy(v.delta)]]};
    case 'intersection':
      if(v.parallel===true&&v.intersects===false&&v.point===null&&v.within_segments===false)
        return {message:'Song song hoặc trùng nhau. Không có giao điểm duy nhất.',points:[]};
      ensure(v.parallel===false&&v.intersects===true&&typeof v.within_segments==='boolean');
      return {message:v.within_segments?'Nằm trên cả hai đoạn.':'Nằm trên phần kéo dài.',points:[['Giao điểm',xy(v.point)]]};
    case 'offset':
      ensure(v.operation==='parallel_offset'&&bounded(v.offset_distance)&&Array.isArray(v.segment)&&v.segment.length===2);
      return {message:'Độ dịch '+v.offset_distance,points:[['A′',xy(v.segment[0])],['B′',xy(v.segment[1])]]};
    case 'snap':{
      if(v.snapped===false&&v.kind==='none'&&v.distance===null)return {message:'Không có điểm trong dung sai.',points:[]};
      const name=v.kind==='vertex'?'Đỉnh':v.kind==='midpoint'?'Trung điểm':v.kind==='perpendicular'?'Hình chiếu':'';
      ensure(name&&v.snapped===true&&bounded(v.distance)&&v.distance>=0);
      return {message:'Khoảng cách '+v.distance,points:[[name,xy(v.point)]]};
    }
  }
}
