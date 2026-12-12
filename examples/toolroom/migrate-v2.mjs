// All writers must use the compatible v2 schema before starting.
// Scan by immutable ID. Migrated rows stay in the result set, preserving offsets.
async function* batches(requests) {
  let rows = [], offset = 0;
  for (;;) {
    const {items, total} = await requests.list({limit:50, offset, sort_by:'id', sort_dir:'asc'});
    for (const row of items) {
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
    offset += items.length;
    if (offset >= total) break;
    if (!items.length) throw new Error('Source page changed, retry migration');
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
