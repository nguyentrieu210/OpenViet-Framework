import {expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Simulate a tab with a verified session; all traffic goes to the loopback fixture.
export async function checkRenewal(browser,origin,principal,points) {
  const page=await browser.newPage({viewport:{width:1440,height:870}});
  const issuer=origin+'/auth/v1/',clientId='example',binding='b'.repeat(43);
  let nonce,attempts=0,issued=0,clock=Date.now(),error;
  let releaseFailure;
  const pendingFailure=new Promise(resolve=>{releaseFailure=resolve});
  const fulfill=(route,json,status=200)=>route.fulfill({status,json});
  await page.clock.install();
  await page.route('**/*',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==='/api/auth/config')return fulfill(route,{issuer,client_id:clientId,
      token_url:issuer+'oidc/token',oidc_pkce_enabled:true,organizations_enabled:true});
    if(path==='/__ovf/id/renew'){
      nonce=req.postDataJSON();
      if(nonce.binding!==binding)error='invalid binding';
      if(++attempts===1){
        await pendingFailure;
        return fulfill(route,{},503);
      }
      return fulfill(route,{query:'?state='+nonce.state+'&code=temporary'});
    }
    if(path==='/auth/v1/oidc/token'){
      const form=new URLSearchParams(req.postData());
      if(form.get('code')!=='temporary'||form.get('client_id')!==clientId||
         createHash('sha256').update(form.get('code_verifier')).digest('base64url')!==nonce.challenge)error='PKCE mismatch';
      return fulfill(route,{access_token:'fresh',expires_in:900,token_type:'Bearer'});
    }
    if(path==='/api/identity')return fulfill(route,{issuer,subject:'sub',organizations:[
      {...principal,status:'active',tenant_id:'another'},
      {...principal,status:'active',user_id:attempts>=3?'different':principal.user_id}]});
    if(path.endsWith('/session')&&path.startsWith('/api/organizations/')){
      if(path!=='/api/organizations/'+principal.tenant_id+'/session'||req.headers().authorization!=='Bearer fresh')error='wrong tenant';
      issued++;
      return fulfill(route,{token:'ovf_session_renewed',expires_at:new Date(clock+900000).toISOString()});
    }
    await route.continue();
  });
  await page.addInitScript(({issuer,clientId,binding,principal})=>{
    if(self!==top)return;
    localStorage.setItem('ovf:appearance:v1','dark');
    sessionStorage.setItem('ovf:session:token','ovf_session_first');
    sessionStorage.setItem('ovf:session:metadata',JSON.stringify({apiBase:'',issuer,clientId,binding,
      expiresAt:Date.now()+900000,sourceToken:'before',member:principal}));
  },{issuer,clientId,binding,principal});
  try{
    await page.goto(origin+'/app?app=openviet_gis');
    await page.locator('[data-tool=openviet_gis] input[type=file]').setInputFiles({name:'flight.geojson',mimeType:'application/geo+json',buffer:points});
    const marker=await page.getByTestId('gis-local-feature').first().elementHandle();
    const token=()=>page.evaluate(()=>sessionStorage.getItem('ovf:session:token'));
    // Only observe the clock installed in this isolated page. Always delegate
    // unchanged. The route receiving a request does not mean that React has
    // consumed the response and scheduled a retry yet.
    await page.evaluate(()=>{
      const schedule=window.setTimeout;
      const timers=window.renewalTimers=[];
      window.setTimeout=function(handler,delay,...args){
        const id=schedule.call(window,handler,delay,...args);
        if(delay===15000||delay>=100000)timers.push(delay);
        return id;
      };
    });
    const scheduled=(min,max)=>page.evaluate(([a,b])=>window.renewalTimers.some(d=>d>=a&&d<=b),[min,max]);
    const resetLog=()=>page.evaluate(()=>{window.renewalTimers.length=0});
    await page.clock.fastForward(781000);
    await expect.poll(()=>attempts).toBe(1);
    assert.equal(await token(),'ovf_session_first');
    await resetLog();
    releaseFailure();
    await expect.poll(()=>scheduled(15000,15000)).toBe(true);
    assert.equal(await token(),'ovf_session_first');
    await resetLog();
    clock=await page.evaluate(()=>Date.now()+16000);
    await page.clock.fastForward(16000);
    await expect.poll(token).toBe('ovf_session_renewed');
    assert.equal(attempts,2);
    await expect.poll(()=>scheduled(750000,780000)).toBe(true);
    assert.equal(await marker.evaluate(n=>n.isConnected),true);
    await resetLog();
    await page.clock.fastForward(781000);
    await expect.poll(()=>attempts).toBe(3);
    await expect.poll(()=>scheduled(100000,120000)).toBe(true);
    assert.equal(await token(),'ovf_session_renewed');
    assert.equal(error,undefined);
    assert.equal(issued,1);
    await page.clock.fastForward(121000);
    await expect.poll(token).toBe(null);
    assert.equal(attempts,3);
    assert.equal(issued,1);
    console.log('13-minute renewal, retry, PKCE, GIS retention, membership mismatch and expiry passed.');
  }finally{releaseFailure();await page.close()}
}
