// All server instances must be on the compatible v2 schema before starting.
// A stale plan is rejected atomically. Re-plan from the current drafts on retry.
export async function planV2(requests) {
  const rows = [];
  let offset = 0;
  for (;;) {
    const {items, total} = await requests.list({limit:50, offset, sort_by:'id', sort_dir:'asc'});
    for (const row of items) {
      if (row.doctype_version === 2) continue;
      if (row.doctype_version !== 1 || row.status !== 'draft' || row.workflow_state !== 'draft') {
        throw new Error('Review unsupported request separately: '+row.id);
      }
      rows.push({id:row.id, expected_version:row.version, data:{origin:row.data.origin ?? 'legacy'}});
      if (rows.length > 100) throw new Error('More than 100 legacy drafts require a staged upgrade');
    }
    offset += items.length;
    if (offset >= total) return rows;
    if (!items.length) throw new Error('Source page changed, retry migration');
  }
}

export async function migrateV2(requests) {
  const rows = await planV2(requests);
  if (!rows.length) return 0;
  const result = await requests.migrateDrafts(1, 2, rows);
  if (result.migrated !== rows.length) throw new Error('Unexpected migration count');
  if ((await planV2(requests)).length) throw new Error('Legacy drafts remain, re-plan before installation');
  return result.migrated;
}
