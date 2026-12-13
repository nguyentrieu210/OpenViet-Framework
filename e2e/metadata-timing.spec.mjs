import {test,expect} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
import {isolatedQaUser,loginToWorkbench} from './helpers.mjs';

// Use only the private demo.Task database created by scripts/metadata-benchmark.mjs --seed.
test('measure Workbench against a restored metadata benchmark fixture',async({page,baseURL,browser})=>{
  const output=process.env.OVF_BENCH_RESULT;
  test.skip(!output||process.env.OVF_DISPOSABLE_DB!=='yes','Opt-in performance fixture');
  expect(new URL(baseURL).hostname).toBe('127.0.0.1');
  test.setTimeout(180000);
  page.setDefaultTimeout(9000);
  const {token}=isolatedQaUser('fixture','3cd5a831-98a0-4029-a5c0-b262e0f0498d','admin');
  const results={browser:browser.version()};
  const samples={list:[],filter:[],form:[],save:[]};
  const btn=(root,label)=>root.getByRole('button',{name:label,exact:true});
  const list=page.locator('div.panel').filter({has:page.getByLabel('Tìm tất cả bản ghi')}).last();
  const search=list.getByLabel('Tìm tất cả bản ghi');
  const subject=page.locator('form.metadata-form:visible [id$="-field-subject"]');
  const response=method=>page.waitForResponse(r=>r.url().includes('/api/docs/demo/Task'+(method==='GET'?'?':'/'))&&r.request().method()===method);
  const painted=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  async function measure(key,i,action) {
    const start=performance.now();
    await action();
    await painted();
    if(i>=0) samples[key].push(+(performance.now()-start).toFixed(3));
  }
  await loginToWorkbench(page,token);
  await page.keyboard.press('Control+k');
  const palette=page.locator('dialog.command-dialog:not(.session-dialog)');
  await palette.locator('input').fill('Công việc');
  await palette.getByRole('option').filter({hasText:'Công việc'}).first().click();
  await expect(list.locator('.wb-pagination')).toContainText('/ 1024 bản ghi');
  for(let i=-4;i<30;i++){
    await measure('filter',i,async()=>{
      const req=response('GET');
      await search.fill('Fixture 1000');
      const result=await (await req).json();
      expect(result.total).toBe(1);
      await list.getByRole('row').filter({hasText:'Fixture 1000'}).waitFor();
    });
    await measure('form',i,async()=>{
      await btn(list.getByRole('row').filter({hasText:'Fixture 1000'}),'Mở').click();
      await subject.waitFor();
      expect(await subject.inputValue()).toContain('Fixture 1000');
    });
    await subject.fill('Fixture 1000 revision '+(i+5));
    let reads=0;
    const countReads=req=>{ if(req.method()==='GET' && req.url().includes('/api/docs/demo/Task?')) reads++; };
    page.on('request',countReads);
    await measure('save',i,async()=>{
      const patch=response('PATCH');
      await btn(page,'Cập nhật bản nháp').click();
      const record=await (await patch).json();
      expect(record.version).toBe(i+6);
      await page.getByText('Đã cập nhật bản nháp',{exact:true}).waitFor();
      await page.getByText('v'+record.version+'.',{exact:false}).last().waitFor();
    });
    page.off('request',countReads);
    if(i>=0) results.listReadsDuringSave=(results.listReadsDuringSave??0)+reads;
    const filtered=response('GET');
    await page.getByRole('tab',{name:/Danh sách/}).click();
    await filtered;
    const reset=response('GET');
    await search.fill('');
    expect((await (await reset).json()).total).toBe(1024);
    await list.locator('tbody tr').nth(24).waitFor();
    // Switch away, then measure list activation and refetch without a filter.
    await btn(list.locator('tbody tr').first(),'Mở').click();
    await subject.waitFor();
    await measure('list',i,async()=>{
      const req=response('GET');
      await page.getByRole('tab',{name:/Danh sách/}).click();
      expect((await (await req).json()).total).toBe(1024);
      await list.locator('tbody tr').nth(24).waitFor();
    });
  }
  for(const [key,values] of Object.entries(samples)){
    const ordered=values.toSorted((a,b)=>a-b);
    results[key]={p50:ordered[14],p95:ordered[28],samples:values};
  }
  await writeFile(output,JSON.stringify(results,null,2));
});
