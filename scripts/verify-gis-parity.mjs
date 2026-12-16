import {inspect,summary,requireEvidence} from './gis-evidence.mjs';
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const root=process.env.OVF_LEGACY_GIS||'../legacy-gis';
const read=p=>readFileSync(p,'utf8');
const spec=read('specs/029-gis-parity/spec.md');
const tasks=read('specs/029-gis-parity/tasks.md');
const rows=read('docs/gis-command-audit.md').split('\n').filter(line=>/^\| [A-Z]+-\d+ /.test(line))
  .map(line=>line.split('|').slice(1,-1).map(cell=>cell.trim()));
const inventory=JSON.parse(execFileSync(process.execPath,['scripts/gis-legacy-inventory.mjs',root],{encoding:'utf8'}));
const original=JSON.parse(execFileSync('git',['-C',root,'show',inventory.sha+':tests/fixtures/legacy-qgis/evidence/manifest.json'],{encoding:'utf8'}));
const terms=value=>value==='—'?[]:value.split(/\s+/);
const ids=rows.map(r=>r[0]);
assert.equal(new Set(ids).size,rows.length);
assert.deepEqual(ids.filter(k=>!k.startsWith('EXT-')).sort(),original.rows.map(r=>r.id).sort());
assert.deepEqual(rows.flatMap(r=>terms(r[3])).sort(),inventory.catalog.map(c=>c.id).sort());
assert.deepEqual(rows.flatMap(r=>terms(r[4])).sort(),inventory.webAliases.sort());
for(const [alias,id] of Object.entries(inventory.bridge)){
  assert.ok(rows.some(r=>terms(r[3]).includes(id)&&terms(r[4]).includes(alias)),alias);
}
assert.deepEqual(rows.map(r=>r[1]).sort(),[...spec.matchAll(/\*\*(FR-\d+)\*\*/g)].map(m=>m[1]).sort());
const records=inspect();
assert.deepEqual(records.map(r=>r.id).sort(),[...ids].sort());
const acceptance=read('docs/qa/gis/acceptance.md');
for(const r of records){
  assert.ok(!['MISSING','INVALID','INCOMPLETE'].includes(r.status),r.id+' '+r.status);
  assert.ok(acceptance.includes('['+r.id+']('+r.id+'.md)'),r.id);
}
console.log(summary(records));
const cases=[];
for(const [id,fr,status,,,owner] of rows){
  assert.ok(['B','P','U'].includes(status),id);
  assert.ok(spec.includes('**'+fr+'** '+id+' — '),fr);
  assert.ok(tasks.includes(fr+' '+id+' '),id);
  assert.ok(existsSync('packages/workbench/src/gis/'+owner),owner);
  const file='e2e/parity/'+id+'.mjs';
  if(existsSync(file))cases.push(file);
  const staged=process.env.OV_SPEC_FILES?JSON.parse(process.env.OV_SPEC_FILES):[];
  if(staged.includes('docs/qa/gis/'+id+'.md'))assert.ok(existsSync(file),'Missing '+file);
}
console.log('Spec inventory',rows.length,'requirements',original.rows.length,'reference rows',inventory.counts);
console.log('Dedicated comparison suites present:',cases.length,'of',rows.length);
// Run the frame sampler alone, after the functional browsers have closed.
for(const timed of [false,true]){
  const group=cases.filter(file=>file.endsWith('/COLLAB-08.mjs')===timed);
  if(group.length)execFileSync(process.execPath,['--test','--test-concurrency=4',...group],{stdio:'inherit'});
}
if(process.argv.includes('--accept')){
  assert.equal(cases.length,rows.length,'Missing paired tests');
  requireEvidence(records);
  console.log('Evidence available for manual review');
}
