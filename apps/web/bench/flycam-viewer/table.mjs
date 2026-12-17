// Print the bench summary as a Markdown table, one row per scenario: node table.mjs out.json [label]
import { readFileSync } from 'node:fs';
const [file, label = ''] = process.argv.slice(2);
const { summary } = JSON.parse(readFileSync(file, 'utf8'));
const r = (v) => (v == null || !Number.isFinite(v) ? '-' : v >= 100 ? Math.round(v) : +v.toFixed(1));
console.log('| Kịch bản | Tải 1 phút | Khung đầu ms | Thao tác ms (p50 / p95 tới khung, p95 tới xong) | CPU luồng chính ms mỗi thao tác | Tác vụ dài (mở / thao tác / dài nhất ms) | Heap MiB | RSS hiển thị + GPU MiB | Lệnh vẽ mỗi thao tác |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const [name, s] of Object.entries(summary ?? {})) {
  const inputs = Object.entries(s.inputs)
    .map(([t, v]) => `${t} ${r(v.frameMs)} / ${r(v.frameP95Ms)}, ${r(v.settleP95Ms)}`)
    .join('; ');
  const calls = Object.entries(s.callsPerInput ?? {})
    .filter(([, v]) => v)
    .map(([k, v]) => k + ' ' + v)
    .join(', ');
  console.log(
    `| ${label}${name} | ${s.load1.join(', ')} | ${r(s.firstViewMs)}${s.previewMs ? ' (xem trước ' + r(s.previewMs) + (s.cloudMs ? ', đám mây ' + r(s.cloudMs) : '') + ')' : ''} | ${inputs || '-'} | ${r(s.mainCpuMsPerInput)} | ${s.longTasksView ?? '-'} / ${s.longTasksInteract ?? '-'} / ${r(s.longTaskMaxMs)} | ${s.heapViewMiB}/${s.heapEndMiB} | ${s.rendererRssMiB} + ${s.gpuRssMiB} | ${calls || '-'} |`,
  );
  if (s.errors?.length) console.log('<!-- ' + name + ' errors: ' + s.errors.join(' | ').slice(0, 400) + ' -->');
  if (s.lasMs) console.log('<!-- ' + name + ' cloud.las ' + r(s.lasMs) + ' ms; bounds off by ' + r(s.lasBoundsMm) + ' mm; pdal ' + JSON.stringify(s.pdal ?? null) + ' -->');
  if (s.probe) console.log('<!-- probe ' + JSON.stringify(s.probe) + ' ' + s.version + ' -->');
}
