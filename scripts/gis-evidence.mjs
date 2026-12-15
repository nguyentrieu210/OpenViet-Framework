import {readFileSync, lstatSync} from 'node:fs';
import {resolve,relative,dirname,sep} from 'node:path';

const dir='specs/029-gis-parity';
function read(root,name){
  const path=resolve(root,name);
  if(relative(root,path).startsWith('..'+sep))throw Error('Unsafe evidence path');
  for(let p=path;p!==root;p=dirname(p)){
    const stat=lstatSync(p,{throwIfNoEntry:false});
    if(!stat)return '';
    if(stat.isSymbolicLink()||(p===path&&(!stat.isFile()||stat.size>2_000_000)))throw Error('Invalid evidence file '+name);
  }
  return readFileSync(path,'utf8');
}
export function inspect(root=process.cwd()){
  root=resolve(root);
  const get=name=>read(root,name);
  const spec=get(dir+'/spec.md'),tasks=get(dir+'/tasks.md');
  const records=[...spec.matchAll(/^\s*- \*\*(FR-\d{3})\*\* ([A-Z]+-\d{2}) — /gm)];
  if(!records.length||new Set(records.map(m=>m[2])).size!==records.length||new Set(records.map(m=>m[1])).size!==records.length)throw Error('Invalid GIS requirements');
  const mapped=[...tasks.matchAll(/^- \[[ xX]\] (T\d+) (?:\[US\d+\] )?(FR-\d+) ([A-Z]+-\d+) /gm)];
  const rows=records.map(([,fr,id])=>{
    const matches=mapped.filter(m=>m[2]===fr&&m[3]===id&&Number(m[1].slice(1))<=85);
    const task=matches.length===1?matches[0][1]:null;
    const report=get('docs/qa/gis/'+id+'.md');
    const suite=get('e2e/parity/'+id+'.mjs');
    const results=report.split(/\r?\n/).filter(line=>/^Result:/i.test(line.trim()));
    let status='MISSING';
    if(task&&suite.trim()&&report.trim()){
      status=results.length===1&&/^Result: (PASS|DEV|BLOCKED|PARTIAL|FAIL)$/.test(results[0])?results[0].slice(8):'INVALID';
      if(status==='PASS'){
        const fields=['Fixture','Role','Reference','QGIS','Metrics','Failures'];
        if(!/^Commit: [a-f0-9]{40}$/m.test(report)||fields.some(field=>!new RegExp('^'+field+': \\S.{2,}$','m').test(report)))status='INCOMPLETE';
      }
    }
    return {task,fr,id,status};
  });
  return rows;
}
export function summary(rows){
  const open=rows.filter(r=>r.status!=='PASS');
  const totals=new Map();
  for(const r of rows)totals.set(r.status,(totals.get(r.status)??0)+1);
  const list=[...totals].map(([s,n])=>n+' '+s).join(', ');
  const groups=[...new Set(open.map(r=>r.id.split('-')[0]))];
  const focus=groups.map(g=>open.find(r=>r.id.startsWith(g+'-'))).map(r=>r.id+' ('+(r.task??'?')+')');
  return 'SPEC 029 · '+list+'. '+(open.length?'Cần đối chiếu '+open.length+'/'+rows.length+'. Mục đầu mỗi nhóm còn thiếu gồm '+focus.join(', ')+'. Rà hồ sơ docs/qa/gis/<mã>.md và ca e2e/parity/<mã>.mjs trước khi chọn cụm.':'Đủ hồ sơ để duyệt thủ công.');
}
export function requireEvidence(rows){
  if(!rows.length||rows.some(r=>r.status!=='PASS'))throw Error(summary(rows));
}
