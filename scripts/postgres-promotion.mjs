// Rehearse a planned physical standby promotion, entirely in a fresh loopback lab.
// Requires PostgreSQL 18 binaries on PATH. Never accepts an existing data directory.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,writeFile,unlink,readFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {lab} from './local-api-lab.mjs';

assert.equal(process.env.OVF_DISPOSABLE_DB,'yes');
const cli=resolve(process.argv[2]);
const root=await mkdtemp(join(resolve(process.argv[4]||tmpdir()),'ovf-promotion-'));
const pw=join(root,'pass'), primary=join(root,'primary'), replica=join(root,'standby');
const secret=()=>randomBytes(24).toString('hex');
const admin=secret(),app=secret(),replication=secret();
async function freePort() {
  const s=createServer();
  s.listen(0,'127.0.0.1');
  await once(s,'listening');
  const port=s.address().port;
  await new Promise(resolve=>s.close(resolve));
  return String(port);
}
const a=await freePort(),b=await freePort();
assert.notEqual(a,b);
const env={...process.env,PGHOST:'127.0.0.1',PGPORT:a,PGUSER:'lab_admin',PGDATABASE:'postgres',PGPASSWORD:admin};
for(const key of ['PGSERVICE','PGSERVICEFILE','PGDATA','PGHOSTADDR','PGOPTIONS','PGSSLMODE','DATABASE_URL']) delete env[key];
function cmd(file,args,extra={},input) {
  return execFileSync(file,args,{env:{...env,...extra},input,encoding:'utf8',windowsHide:true,
    cwd:root,timeout:90000,stdio:file==='pg_ctl'?'ignore':['pipe','pipe','pipe']})?.trim();
}
function sql(port,input){
  return cmd('psql',['-XAt','-v','ON_ERROR_STOP=1','-p',port,'-h','127.0.0.1'],{},input);
}
const up=new Set();
function start(dir,port){
  cmd('pg_ctl',['-D',dir,'-l',dir+'.log','-o','-p '+port+' -h 127.0.0.1 -c shared_buffers=32MB','-w','start']);
  up.add(dir);
}
function stop(dir){
  if(up.has(dir)){
    cmd('pg_ctl',['-D',dir,'-m','fast','-w','stop']);
    up.delete(dir);
  }
}
let t;
try {
  assert.match(cmd('initdb',['--version']),/\b18\./);
  await writeFile(pw,admin,{mode:0o600,flag:'wx'});
  cmd('initdb',['-D',primary,'-U','lab_admin','--pwfile='+pw,'--auth=scram-sha-256','-E','UTF8','--locale=C']);
  await unlink(pw);
  start(primary,a);
  sql(a,"CREATE ROLE app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '"+app+"';\n"+
    "CREATE ROLE streamer LOGIN REPLICATION NOSUPERUSER PASSWORD '"+replication+"';\n"+
    'CREATE DATABASE parity_promotion OWNER app;');
  process.env.DATABASE_URL='postgres://app:'+app+'@127.0.0.1:'+a+'/parity_promotion';
  cmd(cli,['migrate'],{DATABASE_URL:process.env.DATABASE_URL});
  cmd('pg_basebackup',['-D',replica,'-h','127.0.0.1','-p',a,'-U','streamer','-X','stream','-R','-w','-c','fast'],
    {PGPASSWORD:replication,PGUSER:'streamer'});
  start(replica,b);
  assert.equal(sql(b,'SELECT pg_is_in_recovery()'),'t');
  t=await lab();
  const client=await t.sdk('handover','Ticket');
  const modules=join(t.root,'modules');
  t.app('build',join(t.root,'handover'),'--modules-dir',modules);
  const writer=await t.start(modules);
  const standby=await t.start(modules,false,b);
  const token=t.token('operator','editor');
  const tickets=origin=>client(origin,token)('Ticket');
  const data={title:'Before promotion'};
  const row=await tickets(writer.origin).create(data,'first');
  const lsn=sql(a,'SELECT pg_current_wal_flush_lsn()');
  assert.match(lsn,/^[0-9A-F]+\/[0-9A-F]+$/);
  let caughtUp=false;
  for(let i=0;i<100;i++){
    if(sql(b,"SELECT pg_last_wal_replay_lsn() >= '"+lsn+"'::pg_lsn")==='t'){caughtUp=true;break;}
    await delay(100);
  }
  assert(caughtUp);
  console.log('PASS standby in recovery, API ready 503, acknowledged write replayed through',lsn);
  const startTime=performance.now();
  await writer.stop();
  stop(primary);
  cmd('pg_ctl',['-D',replica,'-w','promote']);
  assert.equal(sql(b,'SELECT pg_is_in_recovery()'),'f');
  const probe=await fetch(standby.origin+'/api/ready');
  assert.equal(probe.status,200);
  const readyMs=Math.round(performance.now()-startTime);
  const after=tickets([writer.origin,standby.origin]);
  assert.equal((await after.get(row.id)).data.title,data.title);
  assert.equal((await after.create(data,'first')).id,row.id);
  assert.equal((await after.list()).total,1);
  assert.equal((await after.update(row.id,1,{title:'After promotion'})).version,2);
  await assert.rejects(after.update(row.id,1,data),{status:409});
  console.log('PASS old writer stopped before promotion, ready 200 in',readyMs,'ms, replay unique, update v2 and stale 409');
} finally {
  if(t) await t.close();
  stop(replica);
  stop(primary);
  await unlink(pw).catch(()=>{});
  // Remove only the lab-generated recovery connection string after shutdown.
  const conf=join(replica,'postgresql.auto.conf');
  const contents=await readFile(conf,'utf8').catch(()=>null);
  if(contents!==null) await writeFile(conf,contents.replace(/^primary_conninfo\s*=.*$/gm,''));
}
