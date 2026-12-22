import {test} from 'node:test'
import assert from 'node:assert/strict'
import {surveyPlan} from './survey.mjs'
test('fixed requires altitude, per-axis uncertainty and no float or ordinary fixes',()=>{
  const fixed={rtkFix:'fixed',altitude:0,precise:true}
  for(const bad of [null,{}, {...fixed,rtkFix:'float'},{...fixed,rtkFix:'single'},{...fixed,altitude:null},{...fixed,precise:false}]){
    assert.throws(()=>surveyPlan({strict:true},[fixed,bad]),/1\/2/)
  }
  assert.equal(surveyPlan({strict:true},[fixed]).gps.qualified,1)
})
test('rows use verified pairs, bounded neighbourhood on full GPS blocks and no GPS preselection with gaps',()=>{
  const fixes=Array(165).fill({})
  const p=surveyPlan({rows:true,cm:4.5},fixes)
  assert.equal(p.match.strategy,'preselect')
  assert.equal(p.match.maxNeighbors,20)
  assert.equal(p.match.verifier,'magsac')
  assert.equal(p.ortho.gsd,0.045)
  assert.equal(p.sparse.baIterations,60)
  assert.equal(surveyPlan({rows:true},[...fixes,null]).match.strategy,undefined)
})
test('AI requires selection, reject unknown weights and invalid resolution',()=>{
  assert.deepEqual(surveyPlan().match,{})
  for(const ai of ['sift','disk','aliked'])assert.equal(surveyPlan({ai}).match.matcher,'lightglue')
  for(const opt of [{ai:'other'},{cm:-1},{cm:Infinity},{cm:0.001}])assert.throws(()=>surveyPlan(opt))
})
