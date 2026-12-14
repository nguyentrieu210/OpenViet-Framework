import test from "node:test";
import assert from "node:assert/strict";
import {
  conditionsMatch as typedConditionsMatch,
  childRowValues, childRowsToPayload, resolveField,
  fieldInputValue,
  fieldPayload,
} from "../src/fieldValues.ts";
import {
  csvCell,
  filterValue,
  normalizeListQuery,
  queryFieldName,
  queryParams,
} from "../src/dataQuery.ts";
test("child edits keep exact timestamps across row moves and share dynamic link targets",()=>{
  const fields=[{name:'target',field_type:'text'},{name:'ref',field_type:'link',target_doctype:'@target'},
    {name:'at',field_type:'datetime'},{name:'day',field_type:'date'},{name:'time',field_type:'time'}];
  const first={target:'demo.Task',ref:'ref',at:'2026-05-12T11:23:00.123456789+07:00',day:'2026-05-12',time:'08:12:34'};
  const row=childRowValues({fields},first);
  const other=childRowValues({fields},{...first,at:'2026-08-12T00:00:00Z'});
  assert.equal(resolveField(fields[1],row,fields).target_doctype,'demo.Task');
  assert.equal(resolveField(fields[1],row,fields).dynamic_link,true);
  const result=childRowsToPayload({fields},[other,{...row,ref:'updated'}]);
  assert.deepEqual(result[1],{...first,ref:'updated'});
  assert.equal(result[0].at,'2026-08-12T00:00:00Z');
  assert.equal(childRowsToPayload({fields},[{...row,at:other.at}])[0].at,'2026-08-12T00:00:00.000Z');
});
const conditionsMatch = (conditions, values) =>
  typedConditionsMatch(conditions, values, [field("decimal")]);
const field = (field_type) => ({ name: "amount", label: "Amount", field_type });

test("decimal conditions keep integers beyond IEEE-754 and fractional precision exact", () => {
  assert.equal(
    conditionsMatch(
      [{ field: "amount", op: "gt", value: "9007199254740992.00" }],
      { amount: "9007199254740993.00" },
    ),
    true,
  );
  assert.equal(
    conditionsMatch([{ field: "amount", op: "eq", value: "12.3000" }], {
      amount: "12.30",
    }),
    true,
  );
  assert.equal(
    conditionsMatch(
      [{ field: "amount", op: "lt", value: "-0.00000000000000000001" }],
      { amount: "-0.00000000000000000002" },
    ),
    true,
  );
  assert.equal(
    conditionsMatch([{ field: "amount", op: "in", value: ["1.00", "2.00"] }], {
      amount: "2",
    }),
    true,
  );
  assert.equal(
    conditionsMatch([{ field: "amount", op: "gte", value: "0" }], {}),
    false,
  );
});

test("JSON, geolocation and datetime fields preserve structured values and instants", () => {
  const json = { nested: ["<script>not HTML</script>", true] };
  assert.deepEqual(
    fieldPayload(field("json"), fieldInputValue(field("json"), json)),
    json,
  );
  assert.deepEqual(
    fieldPayload(field("geolocation"), '{"lat":10.8,"lon":106.7}'),
    { lat: 10.8, lon: 106.7 },
  );
  const instant = "2026-12-09T12:34:56+07:00";
  assert.equal(
    Date.parse(
      fieldPayload(
        field("datetime"),
        fieldInputValue(field("datetime"), instant),
      ),
    ),
    Date.parse(instant),
  );
  assert.equal(fieldPayload(field("json"), "{broken"), "{broken"); // Server validation sees the invalid value.
});

test("integer and decimal payloads avoid silent precision loss", () => {
  assert.equal(fieldPayload(field("integer"), "42"), 42);
  assert.equal(
    fieldPayload(field("integer"), "9007199254740993"),
    "9007199254740993",
  );
  assert.equal(
    fieldPayload(field("decimal"), "9007199254740993.12345"),
    "9007199254740993.12345",
  );
  assert.throws(() => filterValue("9007199254740993", field("integer"), "eq"));
  assert.equal(
    filterValue("9007199254740993.12345", field("decimal"), "eq"),
    "9007199254740993.12345",
  );
});

test("list queries distinguish metadata status from the document envelope and retain server paging", () => {
  assert.equal(queryFieldName("status"), "data.status");
  assert.equal(queryFieldName("created_at"), "data.created_at");
  assert.equal(queryFieldName("amount"), "amount");
  const query = normalizeListQuery({
    q: " matching ",
    status: "draft",
    sort_by: "data.status",
    sort_dir: "asc",
    limit: 50,
    offset: 100,
    filters: [{ field: "amount", op: "gte", value: "100.00" }],
  });
  const params = queryParams(query);
  assert.equal(params.get("offset"), "100");
  assert.equal(params.get("q"), "matching");
  assert.equal(params.get("sort_by"), "data.status");
  assert.deepEqual(JSON.parse(params.get("filters")), query.filters);
  assert.equal(
    normalizeListQuery({ limit: 100000, offset: -1, sort_by: "amount desc;" })
      .limit,
    25,
  );
});

test("CSV neutralizes spreadsheet formulas while retaining signed numeric data", () => {
  assert.equal(csvCell("=SUM(A1:A2)"), `"'=SUM(A1:A2)"`);
  assert.equal(csvCell(" @evil"), `"' @evil"`);
  assert.equal(csvCell("-12.50", "decimal"), '"-12.50"');
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
});

test("typed conditions mirror backend missing values, string identity, timestamps and time semantics", () => {
  const matches = (kind, op, current, expected) =>
    typedConditionsMatch(
      [
        {
          field: "amount",
          op,
          ...(expected === undefined ? {} : { value: expected }),
        },
      ],
      { amount: current },
      [field(kind)],
    );
  assert.equal(matches("text", "eq", "001", "1"), false);
  assert.equal(matches("text", "ne", undefined, "value"), false);
  assert.equal(matches("text", "not_in", "   ", ["value"]), false);
  assert.equal(matches("text", "is_not_set", "   "), true);
  assert.equal(matches("boolean", "eq", false, false), true);
  assert.equal(
    matches(
      "datetime",
      "eq",
      "2026-12-09T12:00:00+07:00",
      "2026-12-09T05:00:00Z",
    ),
    true,
  );
  assert.equal(
    matches(
      "datetime",
      "lt",
      "2026-12-09T05:00:00.000000001Z",
      "2026-12-09T05:00:00.000000002Z",
    ),
    true,
  );
  assert.equal(matches("time", "eq", "08:30", "08:30:00"), true);
  assert.equal(matches("time", "gt", "08:30:01", "08:30"), true);
});

test("Workbench uses the current Rust decimal source and native precision limits", async () => {
  const { readFileSync } = await import("node:fs");
  const { createHash } = await import("node:crypto");
  const { sourceHash } = await import("../src/decimal.generated.js");
  const hash = createHash("sha256");
  for (const path of ["crates/framework/src/decimal.rs", "scripts/decimal-wasm.rs"]) {
    hash.update(readFileSync(new URL("../../../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n"));
  }
  assert.equal(sourceHash, hash.digest("hex"), "Run node scripts/build-decimal.mjs");
  const matches = (amount, op, value) => conditionsMatch([{ field: "amount", op, value }], { amount });
  assert.equal(matches("9".repeat(38), "gt", "0"), true);
  assert.equal(matches("9".repeat(39), "gt", "0"), false);
  assert.equal(matches("-0.00", "eq", "+000"), true);
  assert.equal(matches("1.2000001", "gt", "1.2"), true);
  for (const bad of ["", " 1", "1.", "1e3", "９", "9".repeat(100)]) {
    assert.equal(matches(bad, "gt", "0"), false);
  }
});
