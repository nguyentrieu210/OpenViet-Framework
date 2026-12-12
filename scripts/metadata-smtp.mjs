// Local TLS sink for the real Rust notification queue. No external delivery.
import { strict as assert } from 'node:assert';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createServer } from 'node:tls';
import { setTimeout as wait } from 'node:timers/promises';

assert.equal(process.env.OVF_DISPOSABLE_DB, 'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname, '127.0.0.1');
const [cli, server] = process.argv.slice(2).map(v => resolve(v));
const base = new URL(process.env.OVF_API_PROXY);
assert.equal(base.hostname, '127.0.0.1');
const dir = await mkdtemp(join(tmpdir(), 'ovf-smtp-'));
const messages = [];
const openssl = (...args) => execFileSync(process.env.OPENSSL || 'openssl', args,
  {cwd:dir, stdio:'pipe', windowsHide:true});
let sink;
try {
  openssl('req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=OVF local test',
    '-addext','basicConstraints=critical,CA:TRUE','-keyout','ca.key','-out','ca.pem');
  openssl('req','-new','-newkey','rsa:2048','-nodes','-subj','/CN=127.0.0.1','-keyout','server.key','-out','server.csr');
  await writeFile(join(dir,'server.ext'),'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n');
  openssl('x509','-req','-in','server.csr','-CA','ca.pem','-CAkey','ca.key','-CAcreateserial','-days','1',
    '-extfile','server.ext','-out','server.pem');
  sink = createServer({key:await readFile(join(dir,'server.key')), cert:await readFile(join(dir,'server.pem'))}, socket => {
    let buf='', body=null, to='';
    socket.setEncoding('utf8');
    socket.on('error',()=>socket.destroy());
    socket.write('220 localhost ESMTP\r\n');
    socket.on('data', chunk => {
      buf+=chunk;
      while(buf.includes('\r\n')){
        const pos=buf.indexOf('\r\n'), line=buf.slice(0,pos);
        buf=buf.slice(pos+2);
        if(body!==null) {
          if(line!=='.'){ body+=line+'\n'; continue; }
          messages.push({body,to});
          body=null;
        } else if(line==='DATA') { body=''; socket.write('354 continue\r\n'); continue; }
        else if(line.startsWith('RCPT TO:')) to=line;
        else if(line==='QUIT') { socket.end('221 bye\r\n'); return; }
        socket.write('250 OK\r\n');
      }
    });
  });
  sink.listen(0,'127.0.0.1');
  await once(sink,'listening');
  for(const trusted of [false,true]) {
    const env={...process.env,OVF_AUTH_SECRET:randomUUID()+randomUUID(),OVF_BIND_ADDR:base.host,
      OVF_BLOB_DIR:join(dir,'blobs'),OVF_SMTP_HOST:'127.0.0.1',OVF_SMTP_PORT:String(sink.address().port),
      OVF_SMTP_MODE:'tls',OVF_SMTP_FROM:'fixture@example.invalid'};
    for(const key of ['OVF_SMTP_CA_FILE','OVF_SMTP_USERNAME','OVF_SMTP_PASSWORD','OVF_OUTBOX_WORKER']) delete env[key];
    if(trusted) env.OVF_SMTP_CA_FILE=join(dir,'ca.pem');
    const tenant=randomUUID();
    const token=execFileSync(cli,['mint-token', tenant, 'installer','admin'],{env,encoding:'utf8'}).trim();
    const child=spawn(server,[],{env,stdio:'inherit',windowsHide:true});
    const exit=once(child,'exit');
    try {
      for(let i=0;i<80;i++){
        assert.equal(child.exitCode,null);
        if((await fetch(new URL('/api/health',base)).catch(()=>null))?.ok) break;
        await wait(150);
      }
      async function api(method,path,body) {
        const response=await fetch(new URL('/api/'+path,base),{method,body:JSON.stringify(body),
          headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}, redirect:'error'});
        const payload=await response.json();
        assert.ok(response.ok,path+' '+response.status+' '+JSON.stringify(payload));
        return payload;
      }
      const user={user_id:'alice',display_name:'Alice',roles:['viewer'],email:'old@example.invalid'};
      await api('PUT','admin/users',user);
      const note=await api('POST','notifications',{recipient_user_id:'alice',title:'QA notice',body:'Local fixture'});
      await api('PUT','admin/users',{...user,email:'alice@example.invalid'});
      await api('POST','jobs/run');
      const job=(await api('GET','jobs')).find(j=>j.payload.notification_id===note.id);
      assert.ok(job);
      if(!trusted) {
        assert.notEqual(job.status,'completed');
        assert.ok(job.attempt_count>0);
        assert.equal(messages.length,0);
        console.log('PASS untrusted SMTP certificate rejected');
      } else {
        assert.equal(job.result?.smtp_accepted,true);
        assert.equal(messages.length,1);
        assert.match(messages[0].to,/alice@example\.invalid/);
        assert.ok(messages[0].body.includes(note.id));
        await api('POST','jobs/run');
        assert.equal(messages.length,1);
        console.log('PASS trusted TLS, current recipient, stable Message-ID, no duplicate');
      }
    } finally {
      if(child.exitCode===null) child.kill();
      await exit;
    }
  }
} finally {
  sink?.close();
  await rm(dir,{force:true,recursive:true});
}
