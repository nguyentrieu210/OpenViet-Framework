import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
const hooks = registerHooks({ resolve(specifier, context, next) {
  try { return next(specifier, context); } catch (error) {
    if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) return next(specifier + ".ts", context);
    throw error;
  }
}});
const { visibleColumns, moveColumn, cellChange, editableField } = await import("../src/components/doctype/grid.ts");
hooks.deregister();

test("grid order survives stale, duplicated or removed fields and restores visible defaults", () => {
  const fields = [{name:"a",in_list_view:true},{name:"b"},{name:"c",in_list_view:true}];
  const restore = names => visibleColumns(fields,names).map(f=>f.name);
  assert.deepEqual(restore(["secret","b","b","a"]),["b","a"]);
  assert.deepEqual(restore(["secret"]),["a","c"]);
  const names = ["a","b","c"];
  assert.deepEqual(moveColumn(names,"a","c"),["b","c","a"]);
  assert.deepEqual(moveColumn(names,"c","a"),["c","a","b"]);
  assert.deepEqual(moveColumn(names,"x","a"),names);
  assert.deepEqual(names,["a","b","c"]);
});

test("grid editing respects draft state, field rules, masks and complex controls", () => {
  const field = {name:"amount",field_type:"decimal"};
  const row = {status:"draft",data:{flag:true}};
  const fields = [field,{name:"flag",field_type:"boolean"}];
  const allowed = (changes, record=row, locked=[]) => editableField({...field,...changes},fields,record,new Set(locked));
  assert.ok(allowed({}));
  assert.equal(allowed({},row,["amount"]),false);
  assert.equal(allowed({},{...row,status:"submitted"}),false);
  assert.equal(allowed({read_only:true}),false);
  assert.equal(allowed({mask_preview:{suffix:4}}),false);
  for (const field_type of ["link","table","attach","json","image","geolocation","rich_text"])
    assert.equal(allowed({field_type}),false);
  assert.equal(allowed({visible_when:[{field:"flag",op:"eq",value:false}]}),false);
  assert.equal(allowed({read_only_when:[{field:"flag",op:"eq",value:true}]}),false);
});

test("grid patches preserve exact decimals and false, distinguish clears and reject unsafe integers", () => {
  const change = (field_type,input,extra={}) => cellChange({name:"x",label:"X",field_type,...extra},[],{data:{x:"1"}},input);
  assert.equal(change("decimal","123456789012345678.35000").value,"123456789012345678.35000");
  assert.equal(change("boolean","false").value,false);
  assert.equal(change("integer","").value,null);
  assert.equal(change("integer","1").changed,false);
  assert.ok(change("integer","9007199254740993").error);
  assert.ok(change("text"," ",{required:true}).error);
});
