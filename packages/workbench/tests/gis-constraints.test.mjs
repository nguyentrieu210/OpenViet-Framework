import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {mapPlane,project,unproject,readShape} from '../src/gis/mapGeometry.ts';
import {snapOptions,layerTolerance,tolerance} from '../src/gis/snapOptions.ts';

const hooks=registerHooks({resolve(name,ctx,next){
  return next(name==='./mapGeometry'?'./mapGeometry.ts':name,ctx);
}});
const {constrain,decimal,edgeDirection,inverse,along,validLock}=await import('../src/gis/sketchConstraints.ts');
const {buildSnapIndex}=await import('../src/gis/mapSnap.ts');
hooks.deregister();

const close=(x,y,eps=1e-6)=>assert.ok(Math.abs(x-y)<eps,x+' vs '+y);
test('locks accept decimal commas and reject invalid or incompatible coordinates',()=>{
  assert.equal(decimal(' -0,75 '),-.75);
  for(const s of ['','1.2,3','0xFF','1e2','Infinity'])assert.ok(Number.isNaN(decimal(s)));
  assert.equal(validLock('azimuth',0),true);
  for(const [key,val] of [['azimuth',360],['y',89],['x',181],['distance',0],['distance',NaN]]){
    assert.equal(validLock(key,val),false);
    assert.equal(constrain([1,2],{[key]:val},[0,1]),null);
  }
  assert.deepEqual(constrain([1,2],{x:0}),[0,2]);
  assert.deepEqual(constrain([1,2],{x:0,y:0}),[0,0]);
  assert.equal(constrain([1,2],{x:3,distance:4},[0,1]),null);
  assert.equal(constrain([1,2],{direction:'parallel'}),null);
  assert.equal(constrain([1,2],{distance:250000,azimuth:0},[1,84]),null);
});
test('distance and bearing work at high latitude and across the date line',()=>{
  const a=[179.999,75];
  const b=constrain(a,{distance:3000,azimuth:90},a);
  assert.ok(b[0]<0);
  close(inverse(a,b).distance,3000);
  close(inverse(a,b).azimuth,90);
  const target=along(a,102,31);
  close(inverse(a,constrain(target,{direction:45},a)).azimuth,45);
  close(inverse(a,constrain(target,{distance:20},a)).azimuth,31);
  close(inverse(a,constrain(target,{azimuth:0},a)).distance,102);
});
test('reference edge works in either direction, preserves ground length and rejects zero baselines',()=>{
  const a=[106,70],b=[106.02,70.01],axis=edgeDirection(a,b);
  const dot=p=>edgeDirection(b,p).reduce((sum,c,i)=>sum+c*axis[i],0);
  for(const [target,sign] of [[[107,70],1],[[105,70],-1]]){
    const p=constrain(target,{direction:'parallel',distance:1234},b,a);
    close(dot(p),sign);
    close(inverse(b,p).distance,1234);
    const q=constrain(target,{direction:'perpendicular',reference:axis,distance:345},b);
    close(dot(q),0);
    close(inverse(b,q).distance,345);
  }
  assert.equal(edgeDirection(b,b),undefined);
  assert.equal(constrain(a,{direction:'parallel'},b,b),null);
  assert.equal(constrain(b,{direction:'parallel'},b,a),null);
});
test('layer preferences are sanitised, separate by unit, and scoped',()=>{
  const opts=snapOptions({enabled:true,scope:'selected',pixel:0,mercator:12,selected:['a','a','constructor',null],
    perLayer:{a:{pixel:17,mercator:0},b:{pixel:300},constructor:{pixel:20}}});
  assert.deepEqual(opts.selected,['a']);
  assert.deepEqual(Object.keys(opts.perLayer),['a']);
  assert.equal(opts.pixel,10);
  assert.equal(layerTolerance(opts,'a'),17);
  assert.equal(layerTolerance(opts,'b'),0);
  assert.equal(layerTolerance({...opts,unit:'mercator'},'a'),12);
  assert.equal(layerTolerance({...opts,scope:'active'},'a','b'),0);
  assert.equal(layerTolerance({...opts,scope:'active'},'b','b'),10);
  assert.equal(tolerance('pixel',4.5),undefined);
  assert.equal(tolerance('mercator',.1),.1);
});
test('nearby out-of-scope points do not mask valid edges or vertices in pitched pixel mode',()=>{
  const xy=(x,y)=>unproject([x,y]);
  const entry=(layerId,type,coordinates)=>({ref:{layerId,featureId:'1'},shape:readShape({type,coordinates})});
  const snap=buildSnapIndex([entry('a','Point',xy(0,0)),entry('b','Point',xy(6,0)),
    entry('c','LineString',[xy(-120,4),xy(120,4)])]);
  const plane=mapPlane({width:400,height:300},30,55);
  const screen=p=>{const [x,y]=project(p);return plane.screen([200+x,150-y])};
  const ground=p=>{const [x,y]=plane.ground(p);return xy(x-200,150-y)};
  const pixels={screen,ground,cursor:[200,150]};
  const match=(mode,value)=>snap(xy(0,0),55,undefined,{mode,tolerance:id=>id==='a'?0:value,pixels});
  assert.equal(match('vertex',4),null);
  assert.deepEqual(match('both',10).position,xy(6,0));
  const edge=match('edge',10);
  assert.equal(edge.kind,'edge');
  close(project(edge.position)[1],4);
  assert.equal(match('both',0),null);
});