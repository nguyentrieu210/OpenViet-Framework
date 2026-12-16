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
// Match only anchored acceptance identifiers. Never forward the prose that follows.
function criteria(lines){
  const found=new Map();
  lines.forEach((line,index)=>{
    const match=/^\s*- ([A-Z]+-\d{2,3}\.[a-z]+)(?=\s|$)/.exec(line);
    if(!match)return;
    const key=match[1];
    if(found.has(key))throw Error('Trùng mã '+key+' trong '+dir+'/spec.md ở dòng '+found.get(key)+' và '+(index+1));
    found.set(key,index+1);
  });
  return found;
}
export function inspect(root=process.cwd()){
  root=resolve(root);
  const get=name=>read(root,name);
  const spec=get(dir+'/spec.md'),tasks=get(dir+'/tasks.md');
  criteria(spec.split(/\r?\n/));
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

// Only emit machine-checked IDs and constructed paths. No shell snippets or
// free text from a spec, old report or previous chat becomes a new instruction.
// Only provide identifiers and paths. Keep unknown audit cells out of prompts.
function relatedSource(matrix,r){
  const rows=matrix.filter(c=>c[0]===r.id&&c[1]===r.fr);
  const missing='Cần rà liên kết nguồn trong ma trận.';
  if(rows.length!==1||rows[0].length!==7)return missing;
  const [,,,commands,aliases,owner,source]=rows[0];
  const terms=[commands,aliases].filter(x=>x!=='—').flatMap(x=>x.split(/\s+/));
  if(!terms.every(t=>/^(?:[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+|[A-Z][A-Z0-9_]*)$/.test(t)&&t.length<=80)
    ||!/^[-a-zA-Z0-9_]+\.(?:ts|tsx)$/.test(owner))return missing;
  const reference=/^(?:apps\/frontend|packages\/[-\w]+)\/(?:[-\w]+\/)*[-\w]+(?:\.test)?\.(?:ts|tsx|mjs)$/.test(source);
  return ['  Đọc packages/workbench/src/gis/'+owner,
    reference?'0c49d376/'+source:missing,
    terms.length?'Đối chiếu '+terms.slice(0,12).join(' ')+(terms.length>12?' … xem tiếp trong ma trận':''):''
  ].filter(Boolean).join(' · ');
}
// Surface source locations only. A note in a report is never executed or sent as an instruction.
function references(specLines,taskLines,root,r,extensions,linkedTasks){
  const at=(lines,pattern)=>lines.flatMap((line,i)=>pattern.test(line)?[i+1]:[]).slice(0,4);
  const locate=(path,lines)=>lines.length?path+':'+lines.join(', '):'';
  const extra=[...extensions].filter(([id])=>id.startsWith(r.id+'.')||id.startsWith(r.fr+'.'));
  const related=linkedTasks.filter(t=>t.task!==r.task);
  const latest=(entries,render)=>entries.slice(-6).map(render).join(', ')+(entries.length>6?' … xem thêm trong tệp':'');
  const report='docs/qa/gis/'+r.id+'.md',suite='e2e/parity/'+r.id+'.mjs';
  const data=read(root,report),tests=read(root,suite);
  const notes=at(data.split(/\r?\n/),/\b(?:chưa|còn thiếu|cần so|cần kiểm|bị chặn|thiếu bằng chứng)|\b(?:TODO|FIXME)\b/iu);
  const examples=at(tests.split(/\r?\n/),/^\s*test(?:\.(?:only|skip|todo))?\s*\(/);
  const absent=data?['Commit','Fixture','Role','Reference','QGIS','Metrics','Failures'].filter(field=>
    !new RegExp('^'+field+': \\S','m').test(data)):[];
  return '  '+[
    locate(dir+'/spec.md',at(specLines,new RegExp('^\\s*- \\*\\*'+r.fr+'\\*\\* '+r.id+' — '))),
    locate(dir+'/tasks.md',at(taskLines,new RegExp('^- \\[.\\] '+r.task+' '))),
    extra.length?'Mục bổ sung trong spec.md '+latest(extra,([id,line])=>id+':'+line):'',
    related.length?'Việc liên quan trong tasks.md '+latest(related,t=>t.task+':'+t.line):'',
    tests?locate(suite,examples)||'Cần xác định ca thử':'Thiếu ca thử',
    data?locate(report,notes):'Thiếu hồ sơ',
    absent.length?'Cần bằng chứng cho '+absent.join(', '):''
  ].filter(Boolean).join(' · ');
}
export function research(root,rows,assigned,next=[]){
  const taskLines=read(root,dir+'/tasks.md').split(/\r?\n/);
  const specLines=read(root,dir+'/spec.md').split(/\r?\n/);
  const extensions=criteria(specLines);
  const tasks=taskLines.flatMap((line,index)=>{
    const m=/^- \[[ xX]\] (T\d+) (.+?) \| check: (.+)$/.exec(line);
    if(!m||['T001','T002','T086'].includes(m[1]))return [];
    return [{line:index+1,task:m[1],fr:m[2].match(/\bFR-\d{3}\b/g)??[],cases:m[3].match(/\b[A-Z]+-\d{2}\b/g)??[]}];
  });
  const linked=(r,t)=>r.task===t.task||t.fr.includes(r.fr)||t.cases.includes(r.id);
  const open=rows.filter(r=>r.status!=='PASS'&&r.task);
  const focus=ids=>open.filter(r=>tasks.some(t=>ids.includes(t.task)&&linked(r,t)));
  const requested=focus(next);
  const direct=requested.length?requested:focus(assigned);
  if(!direct.length&&assigned.includes('T086')&&open.length)direct.push(open[0]);
  if(!direct.length)return '';
  const shared=tasks.filter(t=>direct.some(r=>linked(r,t)));
  const nearby=open.filter(r=>!direct.includes(r)&&shared.some(t=>linked(r,t)));
  const list=[...direct,...nearby].slice(0,6);
  const matrix=read(root,'docs/gis-command-audit.md').split(/\r?\n/).filter(l=>l.startsWith('| ')&&l.endsWith('|'))
    .map(l=>l.split('|').slice(1,-1).map(x=>x.trim()));
  const targets=list.map(r=>[r.task,r.fr,r.id,r.status,'docs/qa/gis/'+r.id+'.md','e2e/parity/'+r.id+'.mjs'].join(' ')+'\n'+relatedSource(matrix,r)+'\n'+references(specLines,taskLines,root,r,extensions,tasks.filter(t=>linked(r,t))));
  return '\nCụm cần nghiên cứu trong phạm vi đã giao. Xem các dòng tương ứng ở docs/gis-command-audit.md và đối chiếu nguồn cũ, QGIS, quyền, lưu và mở lại. Ghi phần lệch tái hiện được vào spec, thêm ca nghiệm thu và task với đường dẫn đích trước khi sửa. Không tự mở quyền từ danh sách này.\n'+targets.join('\n');
}
