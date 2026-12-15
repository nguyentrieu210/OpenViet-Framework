import {execFileSync,spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,existsSync,lstatSync,rmSync} from 'node:fs';
import {resolve,relative,dirname,isAbsolute,sep} from 'node:path';
import {createHash} from 'node:crypto';

const [mode,...args]=process.argv.slice(2);
const event=mode==='hook'?JSON.parse(readFileSync(0,'utf8')):{};
const deny=reason=>{throw new Error(reason)};
const read=file=>readFileSync(file,'utf8');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trimEnd();
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const cwd=process.cwd();
const root=git('rev-parse','--show-toplevel');
process.chdir(root);
const state=git('rev-parse','--git-path','ov-spec-task.json');
function pathInRepo(base,name){
  const full=resolve(base,name);
  const file=relative(root,full);
  if(!file||file==='..'||file.startsWith('..'+sep)||isAbsolute(file))deny('Outside repository: '+name);
  for(let p=full;p!==root;p=dirname(p)){
    if(lstatSync(p,{throwIfNoEntry:false})?.isSymbolicLink())deny('Symlink: '+file);
  }
  return file;
}
function load(dir,ids){
  if(!/^specs\/[a-zA-Z0-9_-]+$/.test(dir)||!ids.length)deny('Expected specs/<feature> and task IDs');
  const docs=['spec','plan','tasks'].map(f=>read(pathInRepo(root,dir+'/'+f+'.md')).trim());
  if(docs.some(d=>!d))deny('Incomplete specification');
  const tasks=ids.map(id=>{
    if(!/^T\d{3,}$/.test(id))deny('Invalid task '+id);
    // A blank checkbox contains a space. Normalize it before looking up the ID.
    const lines=docs[2].split('\n').filter(line=>line.replace(/^- \[[ xX]\] /,'').startsWith(id+' ')&&/^- \[[ xX]\] /.test(line));
    if(lines.length!==1)deny('Missing or duplicate task '+id);
    const [summary,check]=lines[0].split(' | check: ');
    const paths=[...summary.matchAll(/\x60([^\x60]+)\x60/g)].map(m=>pathInRepo(root,m[1]));
    const req=summary.match(/(?:FR|SC)-\d+/g);
    if(!req?.length||!req.every(k=>docs[0].includes(k))||!paths.length||!check?.trim())deny('Need requirement, exact paths and check in '+id);
    return {id,summary,paths,check};
  });
  const runner=docs[1].match(/^Verification: (.+)$/m)?.[1];
  if(!runner)deny('Missing Verification command in plan');
  return {dir,ids,tasks,runner,digest:hash(docs)};
}
function active(){
  if(!existsSync(state))deny('Select a task with node scripts/spec-gate.mjs start specs/<feature> T001');
  const saved=JSON.parse(read(state));
  const scope=load(saved.dir,saved.ids);
  if(scope.digest!==saved.digest)deny('Specification changed. Review it and select tasks again.');
  return {...scope,proof:saved.proof};
}
function checkPaths(scope,files){
  const allowed=new Set(scope.tasks.flatMap(t=>t.paths));
  if(!files.length)deny('No files to verify');
  for(const file of files)if(!allowed.has(file))deny('Outside '+scope.ids.join(',')+': '+file);
}
function staged(scope){
  const files=git('diff','--cached','--no-renames','--name-only','-z').split('\0').filter(Boolean);
  checkPaths(scope,files);
  if(git('diff','--name-only','-z','--',...files))deny('Unstaged edits in checked files');
  return hash([scope.ids,scope.digest,git('rev-parse','HEAD'),git('write-tree')]);
}
function run(){
  if(mode==='finish'){rmSync(state,{force:true});return}
  if(mode==='start'){
    const scope=load(args[0],args.slice(1));
    writeFileSync(state,JSON.stringify(scope),{mode:0o600});
    console.log(scope.tasks.map(t=>t.summary+' | check: '+t.check).join('\n'));return;
  }
  const scope=active();
  if(mode==='hook'){
    if(event.hook_event_name==='PreToolUse'){
      const paths=[...String(event.tool_input?.command??'').matchAll(/^\*\*\* (?:Update File|Add File|Delete File|Move to): (.+)$/gm)];
      checkPaths(scope,paths.map(m=>pathInRepo(event.cwd||cwd,m[1].trim())));
    }else{
      context(scope.dir+' only. '+scope.tasks.map(t=>t.summary+' | check: '+t.check).join('\n'));
    }
    return;
  }
  if(mode==='status'){console.log(scope.tasks);return}
  const fingerprint=staged(scope);
  if(mode==='verify'){
    // Never execute text extracted from a spec. The operator supplies the test runner explicitly.
    if(JSON.stringify(args)!==JSON.stringify(scope.runner.split(' ')))deny('Required command: '+scope.runner);
    writeFileSync(state,JSON.stringify({...scope,proof:null}));
    const files=git('diff','--cached','--no-renames','--name-only','-z').split('\0').filter(Boolean);
    const result=spawnSync(args[0],args.slice(1),{stdio:'inherit',shell:false,
      env:{...process.env,OV_SPEC_FILES:JSON.stringify(files)}});
    if(result.status!==0)deny('Verification failed');
    if(staged(active())!==fingerprint)deny('Checked content changed');
    writeFileSync(state,JSON.stringify({...scope,proof:{fingerprint,runner:args[0]}}));
    return;
  }
  if(mode!=='commit'||scope.proof?.fingerprint!==fingerprint)deny('Run node scripts/spec-gate.mjs verify <test command> on this staged tree');
  console.log('Verified '+scope.dir+' '+scope.ids.join(','));
}
function context(additionalContext){
  console.log(JSON.stringify({hookSpecificOutput:{hookEventName:event.hook_event_name,additionalContext}}));
}
try{run()}catch(error){
  if(mode!=='hook'){console.error(error.message);process.exitCode=1}
  else if(event.hook_event_name==='PreToolUse')console.log(JSON.stringify({hookSpecificOutput:{
    hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:error.message
  }}));
  else context('Read-only until assigned. '+error.message);
}
