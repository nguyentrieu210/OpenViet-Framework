import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { openVietLogin } from '../apps/web/openviet-login.mjs';

test('Bound renewal requires the tab and HttpOnly cookie, respects logout and new MFA', async t => {
  const origin='https://example.invalid', issuer=origin+'/auth/v1/';
  const config={origin,issuer,clientId:'framework',scopes:['openid'],renew:true};
  const adapter=openVietLogin(config);
  const state='s'.repeat(32),challenge='c'.repeat(43);
  const auth={state,challenge,email:'dev@example.invalid',password:'fixture',pow:'dummy'};
  let refresh=0, next=202;
  t.mock.method(https,'request',(options,resolve)=>{
    const stream=new Writable({write(bytes,_,cb){
      const input=JSON.parse(bytes.toString());
      const session=options.path.endsWith('/session');
      const updating=options.path.endsWith('/refresh');
      const logout=options.path.endsWith('/logout');
      if(updating){
        refresh++;
        assert.equal(options.headers.cookie,'test=internal');
        assert.equal(options.headers['x-csrf-token'],'serverOnly');
        assert.equal(input.client_id,'framework');
        assert.equal(input.code_challenge_method,'S256');
        assert.equal(input.code_challenge,challenge);
        assert.equal(input.state,state);
        assert.equal(input.password,undefined);
      }
      const res=Readable.from([JSON.stringify(session?{csrf_token:'serverOnly'}:{})]);
      res.statusCode=session?201:logout?200:updating?next:202;
      res.headers=session?{'set-cookie':['test=internal; HttpOnly']}:{location:origin+'/auth/callback?state='+state+'&code=demo'};
      resolve(res);
      cb();
    }});
    return stream;
  });
  syncBuiltinESMExports();
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()});
  async function send(action,data,cookie=''){
    const req=Object.assign(Readable.from([JSON.stringify(data)]),{url:'/__ovf/id/'+action,method:'POST',
      headers:{origin,host:'example.invalid','content-type':'application/json',cookie}});
    const res={setHeader(k,v){if(k==='Set-Cookie')this.cookie=v},writeHead(s){this.status=s},end(b){this.body=JSON.parse(b)}};
    await adapter(req,res);
    return res;
  }
  const login=await send('login',auth,'ovf_renew=expired');
  assert.equal(login.status,200);
  assert.match(login.cookie,/^ovf_renew=[\w-]{43}; Path=\/__ovf\/id\/; Secure; HttpOnly; SameSite=Strict$/);
  assert.doesNotMatch(JSON.stringify(login),/serverOnly|internal|fixture/);
  const cookie=login.cookie.split(';')[0], input={state,challenge,binding:login.body.binding};
  assert.equal((await send('renew',input)).status,401);
  assert.equal((await send('renew',{...input,binding:'other'},cookie)).status,401);
  assert.equal((await send('renew',{...input,state:''},cookie)).status,400);
  assert.equal(refresh,0);
  next=503;
  assert.equal((await send('renew',input,cookie)).status,503);
  next=202;
  assert.equal((await send('renew',input,cookie)).status,200);
  // End the session locally even without a usable id_token_hint.
  assert.match((await send('logout',input,cookie)).cookie,/Max-Age=0/);
  assert.equal((await send('renew',input,cookie)).status,401);
  const second=await send('login',auth);
  next=200;
  const again=()=>send('renew',{...input,binding:second.body.binding},second.cookie.split(';')[0]);
  assert.equal((await again()).status,401);
  next=202;
  assert.equal((await again()).status,401);
  assert.equal(refresh,3);
});
