import {test} from 'node:test';
import assert from 'node:assert/strict';
import {labelStyle,patchStyle,placeLabel,anchorFor} from '../src/gis/mapLabels.ts';

const size={width:200,height:100};
const shape={points:[],lines:[],polygons:[]};
const pass=p=>p;
test('Screen placement chooses an interior interval outside holes and off-screen rings',()=>{
  const ring=(a,b,c,d)=>[[a,b],[c,b],[c,d],[a,d],[a,b]];
  const polygon={...shape,polygons:[[ring(1,1,199,99),ring(70,1.5,130,98)]]};
  const [x,y]=anchorFor(polygon,pass,size,false);
  assert.ok((x<70||x>130)&&x>1&&x<199&&y>1&&y<99);
  const extended={...shape,polygons:[[ring(-900,-100,180,200)]]};
  assert.equal(anchorFor(extended,pass,size,false),undefined);
  assert.deepEqual(anchorFor(extended,pass,size,true),[90,50]);
});
test('Line labels use projected length, clip partially visible segments and ignore degenerate paths',()=>{
  const line={...shape,lines:[[[100,20],[100,20]],[[-800,40],[30,40],[130,40],[220,40]]]};
  assert.equal(anchorFor(line,pass,size,false),undefined);
  assert.deepEqual(anchorFor(line,pass,size,true),[100,40]);
  assert.deepEqual(anchorFor({...shape,lines:[[[20,0],[20,10],[20,80]]]},pass,size,false),[20,40]);
});
test('Label collision considers actual dimensions, alternate placements and screen edges',()=>{
  const boxes=[];
  assert.equal(placeLabel(boxes,size,[100,50],5,80,20).x,109);
  assert.equal(placeLabel(boxes,size,[100,50],5,80,20).x,11);
  assert.equal(placeLabel(boxes,size,[110,50],0,30,20),undefined);
  assert.equal(placeLabel(boxes,size,[195,90],5,44,18).x,142);
  assert.equal(placeLabel(boxes,size,[15,10],0,50,20),undefined);
});
test('A label style is a scalar allowlist, never a source field, expression, arbitrary color or SVG property',()=>{
  const defaults=labelStyle();
  assert.deepEqual(labelStyle({labelSize:-8,labelPriority:99,labelColor:'url(#bad)',labelPartial:1,labelBackground:'yes',labelSelectedOnly:[],labelField:'id',expression:'x'}),defaults);
  const copied=labelStyle({labelField:'id',labelSize:23,labelSelectedOnly:true,labelColor:'#bb2233'});
  const r={meta:{id:'1',geometryType:'Point',fields:[{id:'title'}],readable:true},color:'#123456',visible:true,
    ref:{group:'A',display:{labelField:'title',settings:{x:123}},style:{width:3,radius:5}}};
  const next=patchStyle(r,{labels:copied,hidden:true,opacity:.6,radius:7,width:8});
  assert.deepEqual(next.ref.display,{labelField:'title',settings:{x:123},labelSelectedOnly:true,labelSize:23,labelColor:'#bb2233',labelHidden:true});
  assert.equal(next.ref.style.width,3);
  assert.equal(next.ref.style.radius,7);
  assert.equal(next.ref.style.opacity,.6);
  assert.equal(next.ref.group,'A');
  assert.equal(patchStyle(next,{hidden:false}).ref.display.labelField,'title');
  assert.equal(r.ref.display.labelHidden,undefined);
  const denied={...r,meta:{...r.meta,readable:false}};
  assert.equal(patchStyle(denied,{labels:copied}),denied);
  const blank={...r,ref:undefined};
  assert.equal(patchStyle(blank,{hidden:true}),blank);
});
