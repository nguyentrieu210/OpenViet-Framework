// Test-only process manager. No connection strings or credentials in logs.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

export async function lab(secret=randomUUID()+randomUUID()) {
  assert.equal(process.env.OVF_DISPOSABLE_DB,'yes');
  const db=new URL(process.env.DATABASE_URL);
  assert.equal(db.hostname,'127.0.0.1');
  assert.match(db.pathname,/^\/parity_[a-z0-9_]+$/);
  const [cli,server,dir=tmpdir()]=process.argv.slice(2).map(p=>resolve(p));
  const root=await mkdtemp(join(dir,'ovf-lab-'));
  const tenant=randomUUID();
  const env={...process.env,OVF_AUTH_SECRET:secret,
    OVF_BLOB_DIR:join(root,'blobs'),OVF_AUTO_MIGRATE:'0',
    OVF_OUTBOX_WORKER:'0',OVF_RATE_LIMIT_PER_MIN:'100000'};
  const cmd=(...args)=>execFileSync(cli,args,{env,cwd:root,encoding:'utf8',windowsHide:true}).trim();
  const app=(...args)=>JSON.parse(cmd('app',...args));
  const token=(name,role,org=tenant)=>cmd('mint-token',org,name,role,'1800');
  const processes=new Set();
  async function start(modules,ready=true,standbyPort){
    const socket=createServer();
    socket.listen(0,'127.0.0.1');
    await once(socket,'listening');
    const bind='127.0.0.1:'+socket.address().port;
    await new Promise(resolve=>socket.close(resolve));
    const origin='http://'+bind;
    const url=new URL(db);
    if(standbyPort) url.port=String(standbyPort);
    else if(!ready) url.searchParams.set("options","-c default_transaction_read_only=on");
    const api=spawn(server,[],{cwd:root,env:{...env,DATABASE_URL:url.href,OVF_MODULES_DIR:modules,OVF_BIND_ADDR:bind},
      stdio:['ignore','ignore','inherit'],windowsHide:true});
    const stopped=once(api,'exit');
    async function stop(){
      if(api.exitCode===null && !api.killed) api.kill();
      await stopped;
      processes.delete(stop);
    }
    processes.add(stop);
    for(let i=0;i<150;i++){
      if(api.exitCode!==null) throw Error('server stopped');
      const r=await fetch(origin+'/api/ready',{signal:AbortSignal.timeout(3500)}).catch(()=>null);
      if(r){
        assert.equal(r.status,ready?200:503);
        assert.deepEqual(await r.json(),{ready});
        assert.equal(r.headers.get('cache-control'),'no-store');
        return {origin,stop};
      }
      await delay(100);
    }
    throw Error('server did not start');
  }
  async function sdk(id,doctype){
    app('new',id,'--dir',root,'--doctype',doctype);
    return (await import(pathToFileURL(join(root,id,'client.mjs')))).connect;
  }
  return {root,app,start,token,sdk,tenant,close:()=>Promise.all([...processes].map(fn=>fn()))};
}
