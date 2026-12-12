// Run as the tenant administrator during the maintenance window before v2 traffic.
export async function migrateV2(requests) {
  let changed = 0;
  let offset = 0;
  for (;;) {
    // The primary key stays fixed when updated_at changes.
    const {items, total} = await requests.list({limit:50, offset, sort_by:'id', sort_dir:'asc'});
    for (const row of items) {
      if (row.doctype_version >= 2) continue;
      if (row.status !== 'draft' || row.workflow_state !== 'draft') {
        throw new Error('Review non-editable v1 request separately: '+row.id);
      }
      const next = await requests.update(row.id, row.version, {origin:row.data.origin ?? 'legacy'});
      if (next.doctype_version !== 2 || !next.data.origin) throw new Error('Expected v2 metadata');
      changed++;
    }
    offset += items.length;
    if (offset >= total) return changed;
    if (!items.length) throw new Error('Source page changed during maintenance');
  }
}
