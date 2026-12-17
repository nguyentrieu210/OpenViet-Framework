import test from 'node:test';
import assert from 'node:assert/strict';
import {formatMoney, moneyCurrency, parseMoney, previewProduct} from '../src/money.ts';
import {currencies,stockUnits} from '../src/referenceData.ts';
import {progress,validateTransfer} from '../../../apps/web/src/erp/business/orderFlow.ts';
import {regimes} from '../../../apps/web/src/erp/business/accounting/charts.ts';
import {checkSource,relatedActions,sourceKey} from '../../../apps/web/src/erp/business/relatedActionRules.ts';
import {draftKey} from '../src/draftKey.ts';

test('group money without floating point coercion or rounding stored fractions',()=>{
  assert.equal(formatMoney('-9007199254740993.50','USD'),'-9.007.199.254.740.993,50');
  assert.equal(formatMoney('1000000.00','VND'),'1.000.000');
  assert.equal(formatMoney('1020.0010','VND'),'1.020,001');
  assert.equal(formatMoney('1234','JPY'),'1.234');
  assert.equal(formatMoney('1234','KWD'),'1.234,000');
  assert.equal(formatMoney('1234.','USD',true),'1.234,');
  assert.equal(parseMoney('1.250.000 ₫'),'1250000');
  assert.equal(parseMoney('1.250,50 USD'),'1250.50');
  assert.equal(parseMoney('$1,250.50'),'1250.50');
  assert.equal(parseMoney('1250.50'),'1250.50');
  assert.equal(previewProduct('6.2','1250000'),'7750000.0');
  assert.equal(previewProduct('9007199254740993','1.01'),'9097271247288402.93');
  assert.equal(previewProduct('','15'),'');
  const field={field_type:'decimal',name:'quantity',label:'Số lượng'};
  assert.equal(moneyCurrency(field),undefined);
  assert.equal(moneyCurrency({...field,name:'amount_vnd'}),'VND');
  assert.equal(moneyCurrency({...field,label:'Đơn giá (đ)'}),'VND');
  assert.equal(moneyCurrency({...field,label:'Đơn giá (USD)'}),'USD');
});

test('reference codes are unique and common Vietnamese units and currencies are available',()=>{
  for(const list of [currencies,stockUnits])assert.equal(new Set(list.map(x=>x.value)).size,list.length);
  assert.deepEqual(currencies.slice(0,2).map(c=>c.value),['VND','USD']);
  for(const unit of ['kg','m²','m³','thùng','cái','ha','buồng','tấn','bao'])
    assert(stockUnits.some(x=>x.value===unit));
});

test('enterprise and SME charts use distinct level-one accounts, without assigning 911 a false balance class',()=>{
  const [enterprise,sme,micro,household]=regimes.map(r=>new Map(r.rows.map(row=>[row.code,row])));
  assert.equal(enterprise.size,71);
  assert.equal(sme.size,49);
  assert.equal(enterprise.get('215').type,'asset');
  assert.equal(sme.has('215'),false);
  assert.equal(sme.get('336').type,'liability');
  assert.equal(sme.has('521'),false);
  assert.equal(enterprise.has('611'),false);
  assert.equal(sme.get('611').type,'expense');
  assert.notEqual(enterprise.get('155').name,sme.get('155').name);
  for(const chart of [enterprise,sme])assert.equal(chart.get('911').type,'closing');
  assert.equal(micro.size+household.size,0);
});

const order={app:'sales',doctype:'SalesOrder',id:'sale',version:3,status:'submitted',doc_no:'SO-1',tenant_id:'t',
  data:{warehouse:'WH',item:'A',unit_price:'9007199254740993.25',quantity:'1000.3'}};
const row={app:'inventory',doctype:'StockMovement',tenant_id:'t',id:'a',status:'submitted',
  data:{...order.data,quantity:'1000.1',reference:'SO-1',direction:'Xuất'}};
const list=(...items)=>({items,total:items.length});

test('partial fulfillment, cancellation, stable retries and shortage checks',()=>{
  const cancelled={...row,id:'b',status:'cancelled'};
  const state=progress(order,list(row,cancelled));
  assert.equal(state.remaining,'0.2');
  assert.equal(state.key,progress(order,list(cancelled,row)).key);
  assert.notEqual(state.key,progress(order,list(row)).key);
  const data={...state.fields,quantity:'0.2'};
  validateTransfer(state,data,'0.2000');
  assert.throws(()=>validateTransfer(state,data,'0.19999'));
  assert.throws(()=>validateTransfer(state,{...data,quantity:'0.20001'},'1'));
  assert.throws(()=>validateTransfer(state,{...data,warehouse:'Other'},'1'));
  assert.throws(()=>validateTransfer(progress(order,list(row,{...cancelled,status:'draft'})),data,'1'));
  const done=progress(order,list(row,{...row,id:'b',data}));
  assert.equal(done.remaining,'0');
  assert.equal(progress(order,list({...row,data:{...row.data,quantity:'0.3'}})).remaining,'1000');
});

test('never infer outstanding quantities from incomplete, duplicate or mismatched stock rows',()=>{
  assert.throws(()=>progress({...order,status:'draft'},list()));
  assert.throws(()=>progress(order,{...list(row),total:101}));
  assert.throws(()=>progress(order,list(row,row)));
  assert.throws(()=>progress(order,list({...row,tenant_id:'other'})));
  for(const change of [{quantity:undefined},{quantity:'1001'},{direction:'Nhập'},{reference:'SO-2'},{item:'B'}])
    assert.throws(()=>progress(order,list({...row,data:{...row.data,...change}})));
});

test('a customer opens locked opportunity and contact drafts that recheck their source before saving',()=>{
  const customer={app:'crm',doctype:'Customer',id:'c1',version:2,status:'draft',tenant_id:'t',data:{code:'KH01'}};
  const next=relatedActions(customer);
  assert.deepEqual(next.map(n=>[n.title,n.target,n.values.customer,n.locked]),[
    ['Tạo cơ hội','crm.Opportunity','KH01',['customer']],
    ['Ghi liên hệ','crm.ContactLog','KH01',['customer']],
  ]);
  assert.deepEqual(relatedActions({...customer,status:'cancelled'}),[]);
  checkSource(customer,{...customer});
  for(const change of [{version:3},{status:'cancelled'},{tenant_id:'other'},{id:'c2'}])
    assert.throws(()=>checkSource(customer,{...customer,...change}),/Hồ sơ nguồn đã thay đổi/);
  const key=(record,target,user='u1',tenant='t')=>{
    const [app,name]=target.split('.');
    return draftKey(tenant,user,'crm',app,name,undefined,sourceKey(record,target));
  };
  const keys=[
    key(customer,'crm.Opportunity'),key(customer,'crm.ContactLog'),
    key({...customer,id:'c2'},'crm.Opportunity'),key({...customer,version:3},'crm.Opportunity'),
    key(customer,'crm.Opportunity','u2'),key(customer,'crm.Opportunity','u1','t2'),
    draftKey('t','u1','crm','crm','Opportunity'),draftKey('t','u1','crm','crm','Opportunity','record-1'),
  ];
  assert.equal(new Set(keys).size,keys.length);
  assert.equal(keys[0],key(customer,'crm.Opportunity'));
});
