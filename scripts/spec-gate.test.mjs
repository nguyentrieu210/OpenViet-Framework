import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync,symlinkSync} from 'node:fs';
import {spawnSync,execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('Spec gate validates assigned files, patch paths, verification and exact tree',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'ov-spec-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const env={...process.env};
  for(const key of Object.keys(env))if(key.startsWith('GIT_'))delete env[key];
  const git=(...args)=>execFileSync('git',args,{cwd,env});
  const file=(p,s)=>writeFileSync(join(cwd,p),s);
  const script=fileURLToPath(new URL('./spec-gate.mjs',import.meta.url));
  const run=(args,input='')=>spawnSync(process.execPath,[script,...args],{cwd,env,input,encoding:'utf8'});
  git('init','-q');file('source','first');git('add','source');
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','initial');
  mkdirSync(join(cwd,'specs/test'),{recursive:true});
  file('specs/test/spec.md','FR-001 A');
  file('specs/test/plan.md','Verification: node check.mjs');
  file('specs/test/tasks.md',[
    '- [ ] T001 FR-001 `source` | check: fixture',
    '- [ ] T002 FR-001 Extra DO_NOT_FORWARD `other` | check: linked',
    '- [x] T003 FR-001 `other` | check: already',
    '- [ ] T004 FR-0011 `other` | check: different',
    ...['T005','T006','T007','T008','T009','T010'].map(id=>'- [ ] '+id+' FR-001 `other` | check: sibling')
  ].join('\n'));
  const patch=command=>JSON.parse(run(['hook'],JSON.stringify({hook_event_name:'PreToolUse',cwd,tool_input:{command}})).stdout||'{}').hookSpecificOutput?.permissionDecision;
  const valid='*** Update File: source';
  assert.equal(patch(valid),'deny');
  assert.equal(run(['start','specs/test','T999']).status,1);
  assert.equal(run(['start','specs/test','T001']).status,0);
  assert.equal(patch(valid),undefined);
  assert.equal(patch(valid+'\n*** Move to: other'),'deny');
  assert.equal(patch('*** Add File: ../escape'),'deny');
  symlinkSync('source',join(cwd,'link'));
  assert.equal(patch('*** Update File: link'),'deny');
  file('source','changed');git('add','source');
  const verify=()=>run(['verify','node','check.mjs']).status;
  const commit=()=>run(['commit']).status;
  assert.equal(commit(),1);
  assert.equal(run(['verify','true']).status,1);
  const hook=(hook_event_name,rest={})=>JSON.parse(run(['hook'],JSON.stringify({hook_event_name,...rest})).stdout||'{}');
  const shell=command=>hook('PreToolUse',{tool_name:'Bash',tool_input:{command}}).hookSpecificOutput?.permissionDecision;
  const review=kind=>run(['review',kind,'Checked reference, included all fixes in this batch']).status;
  assert.match(hook('UserPromptSubmit').hookSpecificOutput.additionalContext,/spec/);
  for(const name of ['SessionStart','SubagentStart','UserPromptSubmit','Stop','SubagentStop']){
    const event=hook(name),guide=event.reason??event.hookSpecificOutput.additionalContext;
    assert.ok(guide.includes('T002 FR-001 specs/test/tasks.md:2'));
    assert.doesNotMatch(guide,/T003|T004|T010|DO_NOT_FORWARD/);
    assert.match(guide,/stage cả đợt, chạy review ready/);
  }
  assert.equal(hook('Stop').decision,'block');
  assert.equal(hook('SubagentStop').decision,'block');
  assert.equal(hook('Stop',{stop_hook_active:true}).decision,undefined);
  assert.equal(shell('git status'),undefined);
  assert.equal(shell('cd apps/web && pnpm test'),'deny');
  assert.equal(verify(),1);
  assert.equal(review('blocked'),0);assert.equal(hook('Stop').decision,undefined);assert.equal(verify(),1);
  assert.equal(review('ready'),0);assert.equal(shell('pnpm test'),undefined);
  file('check.mjs','process.exit(1)');assert.equal(verify(),1);assert.equal(commit(),1);
  file('check.mjs','process.exit(0)');
  const checked=run(['verify','node','check.mjs']);
  assert.equal(checked.status,0);assert.ok(checked.stdout.includes('T002 FR-001 specs/test/tasks.md:2'));assert.equal(commit(),1);
  assert.equal(hook('Stop').decision,'block');
  // A handed-off task outranks the six nearest siblings.
  const handed=run(['review','next','Checked reference, T010 keeps the shared rule']);
  assert.equal(handed.status,0);assert.match(handed.stdout,/^T010 FR-001 specs\/test\/tasks\.md:10\nT002 FR-001 specs\/test\/tasks\.md:2$/m);
  assert.equal(commit(),0);
  assert.equal(run(['finish']).status,1);
  assert.match(run(['brief']).stdout,/Đối chiếu cây đã kiểm/);
  for(const name of ['Stop','SubagentStop']){
    const output=hook(name);
    assert.equal(output.decision,'block');
    assert.match(output.reason,/Checked reference/);
  }
  for(const name of ['SessionStart','SubagentStart','UserPromptSubmit']){
    assert.match(hook(name).hookSpecificOutput.additionalContext,/Checked reference/);
  }
  assert.equal(review('done'),0);assert.equal(commit(),0);
  assert.equal(hook('Stop').decision,undefined);
  assert.equal(run(['finish']).status,1);
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','checked');
  assert.equal(hook('Stop').decision,undefined);
  file('source','second');assert.equal(run(['finish']).status,1);
  file('source','changed');assert.equal(run(['finish']).status,0);
  assert.equal(run(['start','specs/test','T001']).status,0);
  file('source','second');assert.equal(hook('Stop').decision,'block');assert.equal(shell('node --test'),'deny');assert.equal(commit(),1);git('add','source');assert.equal(commit(),1);
  file('other','external');git('add','other');assert.equal(verify(),1);
  file('specs/test/tasks.md','- [ ] T001 FR-001 `other` | check: fixture');
  assert.equal(patch('*** Update File: other'),'deny');
  const d='specs/029-gis-parity';
  for(const folder of [d,'docs/qa/gis','e2e/parity'])mkdirSync(join(cwd,folder),{recursive:true});
  file(d+'/spec.md','- **FR-001** SHELL-01 — Sample');
  file(d+'/plan.md','Verification: node check.mjs');
  file(d+'/tasks.md','- [ ] T003 [US1] FR-001 SHELL-01 `source` | check: fixture\n- [ ] T086 FR-001 `source` | check: all');
  git('restore','--staged','other');
  const report='docs/qa/gis/SHELL-01.md';
  const setup=()=>{
    assert.equal(run(['start',d,'T086']).status,0);
    assert.equal(review('ready'),0);assert.equal(verify(),0);
  };
  setup();
  assert.match(hook('SessionStart').hookSpecificOutput.additionalContext,/MISSING.*SHELL-01 \(T003\)/);
  assert.equal(review('done'),1);assert.equal(review('next'),1);
  assert.equal(run(['review','next','T999 missing followup task must fail']).status,1);
  const brief=()=>run(['brief']).stdout;
  assert.match(brief(),/Đã kiểm cả đợt/);
  const next=run(['review','next','T003 check shell command aliases and permissions']);
  assert.equal(next.status,0);
  assert.equal(next.stdout,brief());
  assert.match(next.stdout,/SHELL-01 MISSING/);
  assert.match(next.stdout,/T003 check shell/);
  assert.ok(next.stdout.includes(d+'/spec.md:1'));
  assert.ok(next.stdout.includes(d+'/tasks.md:1'));
  assert.match(next.stdout,/Thiếu ca thử · Thiếu hồ sơ/);
  assert.match(next.stdout,/Đối chiếu cây đã kiểm/);
  assert.match(hook('SubagentStop').reason,/T003 check shell/);
  for(const event of ['UserPromptSubmit','SessionStart','SubagentStart','Stop','SubagentStop']){
    const h=hook(event);
    assert.match(h.reason??h.hookSpecificOutput.additionalContext,/T003 FR-001 SHELL-01 MISSING docs\/qa\/gis\/SHELL-01.md e2e\/parity\/SHELL-01.mjs/);
  }
  const originalSpec='- **FR-001** SHELL-01 — Sample';
  const extraTasks='- [ ] T003 [US1] FR-001 SHELL-01 `source` | check: fixture\n- [ ] T086 FR-001 `source` | check: all';
  file(d+'/tasks.md',extraTasks+'\n- [ ] T135 [US1] FR-004 unrelated text `source` | check: SHELL-01');
  file(d+'/spec.md',originalSpec+'\n- SHELL-01.a do not forward\n- FR-001.b never echo\n- SHELL-02.a unrelated');
  assert.equal(run(['start',d,'T003','T086']).status,0);
  for(const name of ['SessionStart','SubagentStart','UserPromptSubmit','Stop','SubagentStop']){
    const h=hook(name),out=h.reason??h.hookSpecificOutput.additionalContext;
    assert.match(out,/SHELL-01\.a:2, FR-001\.b:3/);
    assert.match(out,/T135:3/);
    assert.doesNotMatch(out,/do not forward|never echo|SHELL-02\.a/);
  }
  file(d+'/spec.md',originalSpec+'\n- SHELL-01.a one\n- SHELL-01.a two');
  assert.equal(run(['start',d,'T086']).status,0);
  assert.match(hook('Stop').reason,/Trùng mã SHELL-01\.a .* dòng 2 và 3/);
  file(d+'/spec.md',originalSpec);
  file(d+'/tasks.md',extraTasks);
  setup();
  assert.equal(run(['review','next','T003 check shell command aliases and permissions']).status,0);
  const matrix='docs/gis-command-audit.md';
  file(matrix,'| SHELL-01 | FR-001 | P | workspace.gis | WORKSPACE | Desktop.tsx | apps/frontend/src/CoreCommandBar.tsx |');
  const first=brief();
  assert.match(first,/packages\/workbench\/src\/gis\/Desktop.tsx/);
  assert.match(first,/0c49d376\/apps\/frontend\/src\/CoreCommandBar.tsx/);
  assert.match(first,/workspace\.gis WORKSPACE/);
  file(matrix,'| SHELL-01 | FR-001 | P | $(invalid) | WORKSPACE | Desktop.tsx | ../../outside |');
  const invalid=hook('Stop').reason;
  assert.match(invalid,/Cần rà liên kết/);
  assert.doesNotMatch(invalid,/invalid|outside/);
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','handoff');
  assert.match(run(['start',d,'T003']).stdout,/T003 check shell/);
  file(d+'/spec.md','- **FR-001** SHELL-01 — Sample expanded');
  assert.equal(run(['start',d,'T003','T086']).status,0);
  for(const name of ['UserPromptSubmit','SessionStart','SubagentStart','Stop','SubagentStop']){
    const result=hook(name);
    assert.match(result.reason??result.hookSpecificOutput.additionalContext,/T003 check shell/);
  }
  assert.equal(commit(),1);
  assert.equal(verify(),1);
  assert.equal(run(['start',d,'T086']).status,0);
  assert.doesNotMatch(brief(),/T003 check shell/);
  file('source','third');git('add','source');
  const suite='e2e/parity/SHELL-01.mjs';
  file(suite,"// fixture\ntest('do not surface sensitive text',()=>{})");
  file(report,'Result: DEV\nChưa so $(invalid) với QGIS');
  const refs=hook('SubagentStop').reason;
  assert.ok(refs.includes(suite+':2'));
  assert.ok(refs.includes(report+':2'));
  assert.match(refs,/Cần bằng chứng cho Commit, Fixture, Role/);
  assert.doesNotMatch(refs,/surface sensitive|invalid/);
  for(const [data,key] of [['Result: DEV','DEV'],['Result: PASS\nResult: DEV','INVALID'],['Result: PASS','INCOMPLETE']]){
    file(report,data);
    assert.match(hook('UserPromptSubmit').hookSpecificOutput.additionalContext,new RegExp(key));
    assert.equal(review('done'),1);
  }
  rmSync(join(cwd,report));symlinkSync(join(cwd,'source'),join(cwd,report));
  assert.match(hook('Stop').reason,/Invalid evidence file/);
  rmSync(join(cwd,report));
  file(report,['Result: PASS','Commit: '+'a'.repeat(40),'Fixture: demo','Role: editor','Reference: legacy','QGIS: 3.44','Metrics: demo','Failures: none'].join('\n'));
  // A report can look complete even when neither it nor its suite is in the tested tree.
  setup();assert.equal(review('done'),1);
  git('add',report,suite);
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','evidence','--',report,suite);
  setup();assert.equal(review('done'),0);
  assert.equal(hook('Stop').decision,undefined);
  file(suite,'unstaged replacement');
  assert.equal(commit(),1);
  assert.match(hook('Stop').reason,/khác cây đã kiểm/);
  git('restore','--',suite);
  file(report,git('show', 'HEAD:'+report).toString().replace('Role: editor','Role: other'));
  assert.equal(review('done'),1);
  assert.equal(hook('SubagentStop').decision,'block');
  git('restore','--',report);
  assert.equal(commit(),0);
});
