import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
const hooks = registerHooks({ resolve(specifier, context, next) {
  try { return next(specifier, context); } catch (error) {
    if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) return next(specifier + ".ts", context);
    throw error;
  }
}});
const { displayViews, viewChoices, calendarDate, zonedMidnight, monthWindow, dateWindowQueries, buildRecordTree } = await import("../src/documentViews.ts");
hooks.deregister();

test("automatic views respect readable metadata and never replace a published configuration",()=>{
  const doc={app:"demo",name:"Case",title_field:"secret"};
  const fields=[
    {field_type:"text",name:"subject"},{field_type:"text",name:"secret",mask_preview:true},
    {field_type:"select",name:"priority",options:["A","B"]},
    {field_type:"select",name:"status",options:["new","done"]},
    {field_type:"date",name:"due_date"},{field_type:"datetime",name:"start_at"},
    {field_type:"datetime",name:"end_at"},{field_type:"image",name:"photo"},
  ];
  const choices=displayViews(doc,fields,[]);
  assert.deepEqual(choices.map(v=>v.label),["Kanban","Lịch","Thư viện ảnh"]);
  assert.equal(choices[0].payload.status_field,"status");
  assert.equal(choices[1].payload.start_field,"start_at");
  assert.equal(choices[1].payload.end_field,"end_at");
  assert.equal(choices[2].payload.image_field,"photo");
  assert.ok(choices.every(v=>v.payload.title_field==="subject"));
  const published={key:"board",payload:{...choices[0].payload,status_field:"priority",title:"Theo ưu tiên"}};
  assert.deepEqual(displayViews(doc,fields,[published]).map(v=>v.key),["auto:calendar","auto:gallery","board"]);
  assert.deepEqual(displayViews(doc,fields.slice(0,2),[published]),[]);
  assert.deepEqual(displayViews(doc,[{name:"file",field_type:"attach"},{...fields.at(-1),mask_preview:true}],[]),[]);
});

test("view configuration only offers compatible visible metadata",()=>{
  const doc={app:"demo",name:"Task"};
  const fields=[{name:"label",field_type:"text"},{name:"category",field_type:"link",target_doctype:"Category"}];
  const available=()=>viewChoices(doc,fields).types;
  assert.deepEqual(available(),[]);
  fields.push({name:"start",field_type:"date"},{name:"updated",field_type:"datetime"});
  assert.deepEqual(available(),["calendar"]);
  fields.push({name:"end",field_type:"date"},{name:"state",field_type:"select",options:["a","b"]});
  assert.deepEqual(available(),["calendar","kanban","gantt"]);
  fields.push({name:"parent",field_type:"link",target_doctype:"demo.Task"});
  assert.deepEqual(available(),["calendar","kanban","gantt","tree"]);
});
const config = { start_field: "start", end_field: "end", timezone: "America/New_York", identity_field: "", parent_field: "parent" };
test("date fields never shift timezone and datetime instants follow configured zone", () => {
  assert.equal(calendarDate("2026-03-08", { field_type: "date" }, "America/New_York"), "2026-03-08");
  assert.equal(calendarDate("2026-03-01T01:00:00Z", { field_type: "datetime" }, "America/New_York"), "2026-02-28");
  assert.equal(calendarDate("2026-03-01T01:00:00Z", { field_type: "datetime" }, "Asia/Ho_Chi_Minh"), "2026-03-01");
  assert.equal(calendarDate("2026-02-30", { field_type: "date" }, "UTC"), null);
  assert.equal(calendarDate("2026-03-08T01:30:00", { field_type: "datetime" }, "UTC"), null);
});
test("date windows account for DST and include events spanning the prior month plus unscheduled records", () => {
  assert.equal(zonedMidnight("2026-03-01", "America/New_York"), "2026-03-01T05:00:00.000Z");
  assert.equal(zonedMidnight("2026-04-01", "America/New_York"), "2026-04-01T04:00:00.000Z");
  const queries = dateWindowQueries(config, { field_type: "datetime" }, "2026-03-01", "2026-04-01");
  assert.equal(queries.length, 3);
  assert.deepEqual(queries[1], [{ field: "start", op: "lt", value: "2026-03-01T05:00:00.000Z" }, { field: "end", op: "gte", value: "2026-03-01T05:00:00.000Z" }]);
  assert.deepEqual(queries[2], [{ field: "start", op: "is_null" }]);
  const dates = dateWindowQueries(config, { field_type: "date" }, "2026-03-01", "2026-04-01");
  assert.equal(dates[0][0].value, "2026-03-01");
});
test("month geometry preserves leap days and Monday-first headings", () => {
  assert.equal(monthWindow("2024-02").days.length, 29);
  assert.equal(monthWindow("2026-02").days.length, 28);
  assert.equal(monthWindow("2026-06").firstWeekday, 0);
  assert.throws(() => monthWindow("2026-13"));
});
const row = (id, parent, code = id) => ({ id, data: { parent, code } });
test("tree renders permitted orphans and cycles without losing descendants or looping", () => {
  const roots = buildRecordTree([row("root", null), row("child", "root"), row("orphan", "hidden"), row("a", "b"), row("b", "a"), row("c", "b")], config);
  assert.equal(roots.find(n => n.record.id === "root").children[0].record.id, "child");
  assert.equal(roots.find(n => n.record.id === "orphan").orphan, true);
  assert.equal(roots.find(n => n.record.id === "a").cycle, true);
  assert.equal(roots.find(n => n.record.id === "b").cycle, true);
  assert.equal(roots.find(n => n.record.id === "b").children[0].record.id, "c");
  const coded = buildRecordTree([row("1", null, "001"), row("2", "001", "002")], { ...config, identity_field: "code" });
  assert.equal(coded[0].children[0].record.id, "2");
});
