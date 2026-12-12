// All writers must use the compatible v2 schema before starting.
// Scan by immutable ID so inserts or deletes cannot shift the next page.
async function* batches(requests,upper) {
  let rows = [], after;
  for (;;) {
    const filters=[];
    if (after) filters.push({field:'id',op:'gt',value:after});
    if (upper) filters.push({field:'id',op:'lte',value:upper});
    const {items}=await requests.list({
      limit:50, sort_by:'id', sort_dir:'asc', filters:JSON.stringify(filters)
    });
    for (const row of items) {
      if (!row.id || (after && row.id<=after)) throw new Error('Migration cursor did not advance');
      after=row.id;
      if (row.doctype_version === 2) continue;
      if (row.doctype_version !== 1 || row.status !== 'draft' || row.workflow_state !== 'draft') {
        throw new Error('Review unsupported request separately: '+row.id);
      }
      rows.push({id:row.id, expected_version:row.version, data:{origin:row.data.origin ?? 'legacy'}});
      if (rows.length === 100) {
        yield rows;
        rows = [];
      }
    }
    if (items.length<50) break;
  }
  if (rows.length) yield rows;
}

export async function planV2(requests) {
  let plan = [];
  for await (const rows of batches(requests)) {
    if (plan.length) throw new Error('More than 100 legacy drafts require a staged upgrade');
    plan = rows;
  }
  return plan;
}

async function apply(requests, rows) {
  const result = await requests.migrateDrafts(1, 2, rows);
  if (result.migrated !== rows.length) throw new Error('Unexpected migration count');
  return result.migrated;
}

export async function migrateV2(requests) {
  const rows = await planV2(requests);
  if (!rows.length) return 0;
  const migrated = await apply(requests, rows);
  if ((await planV2(requests)).length) throw new Error('Legacy drafts remain, re-plan before installation');
  return migrated;
}

// Explicit opt-in. Each batch commits independently. On failure, rerun this
// function before registering v2. The schema version on each row is the checkpoint.
export async function migrateV2Staged(requests) {
  let expected = 0;
  for await (const rows of batches(requests)) expected += rows.length;
  if (!expected) return 0;
  let migrated = 0;
  for await (const rows of batches(requests)) migrated += await apply(requests, rows);
  if (migrated !== expected || (await planV2(requests)).length) {
    throw new Error('Source changed, retry migration before installation');
  }
  return migrated;
}

// Opt in after every writer has switched to the compatible schema. The cursor
// never moves backwards. A v2 edit of a v1 row performs its own conversion.
export async function migrateV2Online(requests) {
  const top=await requests.list({limit:1,sort_by:'id',sort_dir:'desc'});
  const upper=top.items[0]?.id;
  if (!upper) return {migrated:0,retries:0};
  let migrated=0, retries=0;
  while (true) {
    try {
      for await (const rows of batches(requests,upper)) {
        migrated+=await apply(requests,rows);
      }
      // Catch old writers or an unfinished conversion, even above the cursor.
      for await (const rows of batches(requests)) {
        if (rows.length) throw new Error('Legacy drafts remain, check all writers before installation');
      }
      return {migrated,retries};
    } catch (error) {
      if (![404,409].includes(error.status) || retries>=3) throw error;
      retries++;
    }
  }
}
