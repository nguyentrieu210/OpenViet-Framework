import test from 'node:test';
import assert from 'node:assert/strict';
import {preset,profile,readLibrary,chromeOptions} from '../src/gis/layoutProfiles.ts';

const tools=[{id:'map',title:'Bản đồ',hideSingleTab:true},{id:'layers',title:'Lớp dữ liệu',tabEdge:'bottom'},
  {id:'browser',title:'Trình duyệt',tabEdge:'bottom'},{id:'details',title:'Thuộc tính'}];
const key=id=>'domain:openviet_gis:'+id;
const group=(id,...views)=>({id,views,activeView:views[0]});
const leaf=(id,...views)=>({type:'leaf',data:group(id,...views),size:290});
function mock(){
  const panels=Object.fromEntries(['map','layers','inspector'].map(id=>[id,{id,contentComponent:id,title:'fake',params:{token:'secret'}}]));
  return {version:1,layout:{panels,activeGroup:'2',
    grid:{root:{type:'branch',size:700,data:[leaf('1','layers'),leaf('2','map')]},width:1280,height:700,orientation:'HORIZONTAL'},
    floatingGroups:[{data:group('3','inspector'),position:{width:380,height:520,left:900,top:480}}]}};
}
test('legacy import converts supported panel IDs, strips all content and fits floating windows',()=>{
  const next=profile(mock(),tools,{width:940,height:460});
  assert.deepEqual(next.layout.floatingGroups[0].position,{width:380,height:460,left:560,top:0});
  assert.equal(next.layout.grid.root.data[0].data.headerPosition,'bottom');
  assert.deepEqual(next.layout.floatingGroups[0].data.views,[key('details')]);
  assert.equal(next.layout.panels[key('map')].title,'Bản đồ');
  assert.doesNotMatch(JSON.stringify(next),/fake|secret|params/);
  const copy=JSON.parse(JSON.stringify(next));
  assert.deepEqual(profile(copy,tools),next);
  assert.deepEqual(readLibrary(JSON.stringify([{name:'GIS',profile:copy}]),tools),[{name:'GIS',profile:next}]);
});
test('reject missing, duplicate or unsupported panels, external windows, invalid groups and invalid extents',()=>{
  for(const mutate of [
    l=>l.grid.root.data.pop(),l=>l.grid.root.data.push(leaf('4','map')),
    l=>l.grid.root.data.push(leaf('1','layers')),
    l=>l.grid.root.data[0].data.activeView='map',
    l=>l.grid.root.data[0].data.id='2',
    l=>l.panels.inspector.contentComponent='unknown',l=>l.activeGroup='9',
    l=>l.popoutGroups=[{url:'about:blank'}],l=>l.edgeGroups={},
    l=>l.grid.width=0,l=>l.grid.root.size=Infinity,l=>l.grid.root.data=[l.grid.root],
    l=>l.floatingGroups[0].position.height=-1,
    l=>l.panels.other={id:'other',contentComponent:'other'},
    l=>l.grid.root.data[0].data.views=['__proto__']
  ]){
    const input=mock();mutate(input.layout);
    assert.throws(()=>profile(input,tools),/không hợp lệ/);
  }
});
test('chrome preferences contain only two booleans and a known icon size',()=>{
  assert.deepEqual(chromeOptions({project:false,layers:0,icons:'unknown',id:'a'}),{project:false,layers:true,icons:'medium'});
  assert.deepEqual(chromeOptions({layers:false,icons:'large'}),{project:true,layers:false,icons:'large'});
  assert.deepEqual(readLibrary(null,tools),[]);
  assert.throws(()=>readLibrary('[{}]',tools));
});
test('toolbar palettes are bounded, unique and contain only known groups',()=>{
  const item={ids:['map'],x:1.5,y:-1,width:9000,height:0,unsafe:true};
  const from=(...palettes)=>chromeOptions({palettes}).palettes;
  assert.deepEqual(from(item),[{ids:['map'],x:1,y:0,width:1600,height:68}]);
  for(const value of [[item,item],[{...item,x:NaN}],[{...item,ids:['untrusted']}],[null]]){
    assert.equal(from(...value),undefined);
  }
  assert.deepEqual(from(item,{ids:['layers'],x:.2,y:.3})[1],{ids:['layers'],x:.2,y:.3});
});

test('three built-in profiles use only available tools and one grid map',()=>{
  const all=[...tools,...['browser','legend','table'].map(id=>({id,title:id}))];
  for(const id of ['qgis','map','analysis']){
    const item=preset(id,all,{width:1250,height:700});
    assert.deepEqual(profile(item,all),item);
    assert.equal(item.layout.panels[key('map')].title,'Bản đồ');
    assert.equal(item.chrome.icons,id==='map'?'small':'medium');
    assert.equal(item.layout.activeGroup,'preset-map');
    assert.equal(item.layout.grid.root.data.reduce((sum,n)=>sum+n.size,0),1250);
    assert.equal(item.layout.floatingGroups,undefined);
  }
  assert.throws(()=>preset('analysis',tools,{width:1250,height:700}));
});
