import { expect, test } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { isolatedQaAdmin } from './helpers.mjs';

test('reconciles a synthetic Frappe survey expense with link, child row and attachment', async ({ request }) => {
  const { token } = isolatedQaAdmin('frappe-migration-admin');
  test.skip(!token, 'Requires the isolated Framework QA tenant');
  const headers = { Authorization: 'Bearer ' + token };
  const suffix = randomUUID().slice(0, 8);

  async function api(method, path, status, data, extraHeaders) {
    const response = await request.fetch(path, { method, headers: { ...headers, ...extraHeaders }, data });
    expect(response.status(), method + ' ' + path).toBe(status);
    return response;
  }
  async function schema(source) {
    const input = { doctype: 'DocType', ...source };
    const dryRun = await (await api('POST', '/api/import/frappe', 200, input)).json();
    expect(dryRun.dry_run_valid, JSON.stringify(dryRun.conflicts)).toBe(true);
    const before = await (await api('GET', '/api/custom-doctypes', 200)).json();
    expect(before.some((doc) => doc.name === dryRun.doctype.name)).toBe(false);
    const published = await (await api('POST', '/api/import/frappe?apply=true', 201, input)).json();
    expect(published.doctype.name).toBe(dryRun.doctype.name);
    return published.doctype.name;
  }
  const partySource = 'QA Survey Vendor ' + suffix;
  const lineSource = 'QA Survey Expense Line ' + suffix;
  const partyType = await schema({ name: partySource, fields: [
    { fieldtype: 'Data', fieldname: 'source_id', reqd: 1, unique: 1 },
    { fieldtype: 'Data', fieldname: 'display_name', reqd: 1 },
  ] });
  await schema({ name: lineSource, istable: 1, fields: [
    { fieldtype: 'Data', fieldname: 'description', reqd: 1 },
    { fieldtype: 'Currency', fieldname: 'amount', reqd: 1 },
  ] });
  const claimType = await schema({ name: 'QA Survey Expense ' + suffix, fields: [
    { fieldtype: 'Data', fieldname: 'source_id', reqd: 1, unique: 1 },
    { fieldtype: 'Link', fieldname: 'vendor', options: partySource, reqd: 1 },
    { fieldtype: 'Table', fieldname: 'lines', options: lineSource, reqd: 1 },
  ] });
  const vendorData = { source_id: 'FR-VENDOR-1', display_name: 'Tổ khảo sát' };
  const importedVendor = await (await api('POST', '/api/docs/custom/' + partyType, 201, { data: vendorData })).json();
  const row = { source_id: 'FR-CLAIM-1', vendor: importedVendor.id, lines: [{ description: 'Đo mốc', amount: '1200000.25' }] };
  const path = '/api/docs/custom/' + claimType;
  const batch = { batch_id: randomUUID(), rows: [row] };
  const preview = await (await api('POST', path + '/import/preview', 200, batch)).json();
  expect(preview.valid_rows).toBe(1);
  expect((await (await api('GET', path, 200)).json()).total).toBe(0);
  const imported = await (await api('POST', path + '/import/apply', 200, batch)).json();
  const id = imported.rows[0].document_id;
  const replay = await (await api('POST', path + '/import/apply', 200, batch)).json();
  expect(replay.rows[0].document_id).toBe(id);
  expect((await (await api('GET', path, 200)).json()).total).toBe(1);
  const saved = await (await api('GET', path + '/' + id, 200)).json();
  expect(saved.data).toMatchObject(row);
  expect(saved.status).toBe('draft');

  const evidence = Buffer.from('Mẫu biên bản khảo sát tổng hợp\n');
  const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const attachment = await (await api('POST', path + '/' + id + '/attachments', 201, evidence, {
    'X-Filename': 'survey-sample.txt', 'Content-Type': 'text/plain',
  })).json();
  const downloaded = await api('GET', '/api/attachments/' + attachment.id + '/download', 200);
  expect(sha256(await downloaded.body())).toBe(sha256(evidence));
  const audit = await (await api('GET', path + '/' + id + '/audit', 200)).json();
  expect(audit).toEqual(expect.arrayContaining([expect.objectContaining({
    action: 'create', document_id: id, data_snapshot: expect.objectContaining({ source_id: row.source_id }),
  })]));
});
