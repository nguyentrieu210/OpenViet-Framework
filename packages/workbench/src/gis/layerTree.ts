// Grouped presentation is independent of the map's paint order. A group
// occupies the position of its first member, including interleaved layers.
import type {LayerState} from './useProject';
export const belongs=(path:string,root:string)=>path===root||path.startsWith(root+'/');
export const cleanPath=(path:string)=>path.split('/').map(part=>part.trim()).join('/');
export const invalidPath=(path:string)=>Array.from(path).length>200||path.split('/').length>4||
  path.split('/').some(part=>!part.trim())||/[\u0000-\u001f\u007f]/.test(path);

export function treeRows(rows:LayerState[]){
  type Branch={children:Entry[]};
  type Entry=Branch|LayerState;
  const groups=new Map<string,Branch>(),root:Branch={children:[]};
  for(const row of rows){
    let parent=root;
    if(row.meta.readable&&row.ref?.group){
      let path='';
      for(const part of row.ref.group.split('/')){
        path=path?path+'/'+part:part;
        let node=groups.get(path);
        if(!node){
          node={children:[]};
          parent.children.push(node);
          groups.set(path,node);
        }
        parent=node;
      }
    }
    parent.children.push(row);
  }
  const out:LayerState[]=[];
  function visit(node:Entry){
    if('children' in node)node.children.forEach(visit);
    else out.push(node);
  }
  visit(root);
  return out;
}

export function pickLayers(visible:string[],selected:Set<string>,anchor:string,target:string,extend:boolean,toggle:boolean){
  const result=new Set(toggle?visible.filter(id=>selected.has(id)):[]);
  const end=visible.indexOf(target);
  if(end<0)return result;
  const start=visible.indexOf(anchor);
  if(extend&&start>=0){
    for(let i=Math.min(start,end);i<=Math.max(start,end);i++)result.add(visible[i]);
  }else if(!result.delete(target))result.add(target);
  return result;
}

export type GroupEdit={kind:'assign'|'remove'|'rename'|'dissolve';ids:string[];from?:string};
export function groupPlan(rows:LayerState[],edit:GroupEdit,input:string){
  const target=cleanPath(input),from=edit.from;
  const {kind}=edit;
  const affected=new Set(edit.ids);
  const paths=new Map<string,string>();
  const existing=rows.filter(r=>r.meta.readable&&!affected.has(r.meta.id)).map(r=>r.ref?.group??'');
  const invalid='Dùng tối đa 4 cấp, 200 ký tự và không để trống tên nhóm.';
  if((kind==='assign'||kind==='rename')&&invalidPath(target))throw Error(invalid);
  if(kind==='rename'&&from){
    if(belongs(target,from))throw Error('Chọn tên mới nằm ngoài nhánh hiện tại.');
    if(existing.some(path=>belongs(path,target)))throw Error('Đã có nhóm cùng đường dẫn.');
  }
  for(const row of rows){
    const id=row.meta.id;
    if(!affected.has(id)||!row.meta.readable)continue;
    const path=row.ref?.group??'';
    let result=target;
    if(kind==='rename'||kind==='dissolve'){
      if(!from||!belongs(path,from))throw Error('Nhóm đã thay đổi. Hãy chọn lại.');
      const parent=from.split('/').slice(0,-1).join('/');
      const rest=path.slice(from.length+1);
      result=[kind==='rename'?target:parent,rest].filter(Boolean).join('/');
      if(kind==='dissolve'&&rest&&existing.some(p=>belongs(p,result)))throw Error('Nhóm con trùng tên ở cấp trên.');
    }else if(kind==='remove')result='';
    if(result&&invalidPath(result))throw Error(invalid);
    paths.set(id,result);
  }
  if(!affected.size||paths.size!==affected.size)throw Error('Không đủ quyền hoặc lớp đã thay đổi.');
  return paths;
}

// Preserve the relative order of both the moved rows and all other rows.
export function moveLayers<T extends {meta:{id:string;readable:boolean}}>(rows:T[],ids:Set<string>,target:string,after:boolean){
  if(!ids.size||ids.has(target))return rows;
  const moving=rows.filter(r=>ids.has(r.meta.id)&&r.meta.readable);
  if(moving.length!==ids.size)return rows;
  const rest=rows.filter(r=>!ids.has(r.meta.id));
  const i=rest.findIndex(r=>r.meta.id===target&&r.meta.readable);
  if(i<0)return rows;
  rest.splice(i+Number(after),0,...moving);
  return rest.every((row,j)=>row===rows[j])?rows:rest;
}
