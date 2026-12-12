import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const [origin, cli, workspace, mode] = process.argv.slice(2);
assert(origin && cli && workspace && ['generate', 'verify'].includes(mode));
const app = 'qa_survey_operations';
const modules = join(workspace, 'modules');
const moduleDir = join(modules, app);
const manifestPath = join(moduleDir, 'app.json');
const reportPath = join(moduleDir, 'reports', 'survey-progress.json');
const base = '/api/docs/' + app;
const projectPath = base + '/SurveyProject';
const reviewPath = base + '/SurveyReview';
const reportEndpoint = '/api/reports';

function command(args, { message } = {}) {
  const result = spawnSync(cli, args, { encoding: 'utf8', timeout: 20_000 });
  assert.ifError(result.error);
  if (message) {
    assert.notEqual(result.status, 0, 'CLI accepted invalid input');
    assert.match(result.stderr, message);
    return undefined;
  }
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

async function generate() {
  const scaffold = [
    'app', 'scaffold', 'survey', '--modules-dir', modules,
    '--id', app, '--label', 'Nghiệm thu khảo sát QA',
  ];
  assert.equal(JSON.parse(command(scaffold)).app_id, app);
  const original = await readFile(manifestPath, 'utf8');
  const reportBytes = await readFile(reportPath, 'utf8');
  command(scaffold, { message: /already exists|file exists/i });
  assert.equal(await readFile(manifestPath, 'utf8'), original);
  assert.equal(await readFile(reportPath, 'utf8'), reportBytes);
  assert.deepEqual(JSON.parse(command(['app', 'lint', moduleDir])), {
    app_id: app, version: 1, doctypes: 3, reports: 1, valid: true,
  });
  command([
    'app', 'scaffold', 'survey', '--id', '../outside', '--label', 'Invalid module',
    '--modules-dir', modules,
  ], { message: /invalid application identity/i });

  const invalid = join(workspace, 'invalid-template');
  await mkdir(join(invalid, 'reports'), { recursive: true });
  const badManifest = JSON.parse(original);
  const review = badManifest.doctypes.find(doc => doc.name === 'SurveyReview');
  review.fields.find(field => field.name === 'project').target_doctype = 'MissingProject';
  await writeFile(join(invalid, 'app.json'), JSON.stringify(badManifest));
  command(['app', 'lint', invalid], { message: /MissingProject/ });
  await writeFile(join(invalid, 'app.json'), original);
  const brokenWorkflow = structuredClone(badManifest);
  const brokenReview = brokenWorkflow.doctypes.find(doc => doc.name === 'SurveyReview');
  brokenReview.fields.find(field => field.name === 'project').target_doctype = 'SurveyProject';
  brokenReview.workflow.transitions[0].to_state = 'missing_review';
  await writeFile(join(invalid, 'app.json'), JSON.stringify(brokenWorkflow));
  command(['app', 'lint', invalid], { message: /missing_review/ });
  await writeFile(join(invalid, 'app.json'), original);
  const badReport = JSON.parse(reportBytes);
  badReport.query_options.aggregates[0].field = 'unknown_metric';
  await writeFile(join(invalid, 'reports', 'survey-progress.json'), JSON.stringify(badReport));
  command(['app', 'lint', invalid], { message: /unknown_metric/ });
  console.log('PASS: Survey CLI scaffold, no overwrite, and native manifest/workflow/report preflight');
}

async function request(path, { method = 'GET', token, body, status = 200 } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(new URL(path, origin), {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const value = response.headers.get('content-type')?.includes('application/json')
    ? await response.json() : await response.text();
  assert.equal(response.status, status, method + ' ' + path + ': ' + JSON.stringify(value));
  return value;
}

async function verify() {
  const tenant = randomUUID();
  const authors = {
    operator: command(['mint-token', tenant, 'survey-author', 'admin', '600']),
    reader: command(['mint-token', tenant, 'survey-reader', 'viewer', '600']),
    reviewer: command(['mint-token', tenant, 'survey-approver', 'approver', '600']),
    outsider: command(['mint-token', randomUUID(), 'other-tenant-admin', 'admin', '600']),
  };
  const health = await request('/api/health');
  assert.equal(health.storage_backend, 'postgres');
  const docMeta = await request('/api/doctypes/' + app + '/SurveyReview');
  assert.equal(docMeta.app, app);
  assert.equal(docMeta.fields.find(field => field.name === 'project').target_doctype, 'SurveyProject');
  assert.equal(docMeta.fields.find(field => field.name === 'evidence').child_doctype, 'SurveyEvidence');
  assert(docMeta.workflow.transitions.find(transition => transition.action === 'accept').forbid_creator);

  const project = await request(projectPath, {
    method: 'POST', token: authors.operator, status: 201,
    body: { data: { project_code: 'SURVEY-12', project_name: 'Dự án nghiệm thu thử', gis_project_ref: randomUUID() } },
  });
  const valid = {
    subject: 'Nghiệm thu tuyến khảo sát', project: project.id, survey_date: '2026-12-12',
    assignment_ref: randomUUID(), inspected_points: 12, outcome: 'ready',
    evidence: [{ evidence_type: 'measurement', reference: 'Số liệu đối chiếu QA' }],
  };
  const create = (data, status = 201) => request(reviewPath, {
    method: 'POST', token: authors.operator, status, body: { data },
  });
  await create({ ...valid, project: randomUUID() }, 422);
  await create({ ...valid, evidence: [{ evidence_type: 'measurement' }] }, 422);
  const review = await create(valid);
  assert.match(review.doc_no, /^SUR-\d{4}$/);
  assert.equal(review.workflow_state, 'draft');
  const action = (token, document, action, { status = 200, comment, version = document.version } = {}) => request(
    reviewPath + '/' + document.id + '/workflow',
    { method: 'POST', token, status, body: { action, expected_version: version, comment } },
  );
  const pending = await action(authors.operator, review, 'send_for_review');
  assert.equal(pending.workflow_state, 'in_review');
  await action(authors.operator, pending, 'accept', { status: 403, comment: 'Self review is forbidden' });
  await action(authors.reader, pending, 'accept', { status: 403, comment: 'Viewer cannot approve' });
  await action(authors.reviewer, pending, 'accept', { status: 400 });
  await action(authors.reviewer, pending, 'accept', { status: 409, comment: 'Stale version', version: review.version });
  const accepted = await action(authors.reviewer, pending, 'accept', { comment: 'Đã đối chiếu đủ bằng chứng' });
  assert.equal(accepted.workflow_state, 'accepted');
  assert.equal(accepted.status, 'submitted');
  assert.equal(accepted.updated_by, 'survey-approver');
  await request(reviewPath + '/' + review.id, { token: authors.outsider, status: 404 });

  const recheck = await create({ ...valid, assignment_ref: randomUUID(), inspected_points: 0, outcome: 'needs_revisit' });
  const recheckPending = await action(authors.operator, recheck, 'send_for_review');
  await action(authors.reviewer, recheckPending, 'accept', { status: 403, comment: 'Missing measurements' });
  const returned = await action(authors.reviewer, recheckPending, 'return_for_correction', { comment: 'Hẹn khảo sát lại' });
  assert.equal(returned.workflow_state, 'draft');

  const definition = JSON.parse(await readFile(reportPath, 'utf8'));
  const saved = await request(reportEndpoint, {
    method: 'PUT', token: authors.operator, body: definition,
  });
  const visible = await request(reportEndpoint, { token: authors.reader });
  assert(visible.some(report => report.id === saved.id));
  const { app: reportApp, doctype, group_by, query_options } = saved;
  const query = { app: reportApp, doctype, group_by, ...query_options };
  const report = await request(reportEndpoint + '/run', {
    method: 'POST', token: authors.reader, body: query,
  });
  assert.deepEqual(report.rows, [
    { workflow_state: 'accepted', count: 1, inspected_points_total: '12' },
    { workflow_state: 'draft', count: 1, inspected_points_total: '0' },
  ]);
  const csv = await request(reportEndpoint + '/export.csv', {
    method: 'POST', token: authors.reader, body: query,
  });
  assert.match(csv, /accepted,1,12/);
  assert.deepEqual(await request(reportEndpoint, { token: authors.outsider }), []);
  const outside = await request(reportEndpoint + '/run', {
    method: 'POST', token: authors.outsider, body: query,
  });
  assert.equal(outside.total_records, 0);
  assert.deepEqual(outside.rows, []);
  console.log('PASS: native Framework metadata, Link and child validation, controlled workflow, saved report, CSV and PostgreSQL tenant isolation');
}

await (mode === 'generate' ? generate() : verify());
