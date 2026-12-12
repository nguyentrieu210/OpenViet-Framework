import { normalizeSearchText, type WorkbenchCommand } from './registries';

// The only labels the model can predict are navigation commands in this session.
// Examples describe destinations, never permission to perform a business action.
const examples = {
  gis: ['bản đồ', 'xem bản đồ địa chính', 'kiểm tra ranh giới thửa đất', 'đo đạc khảo sát', 'tọa độ vị trí', 'lớp dữ liệu không gian', 'tra cứu lô đất', 'map'],
  erp: ['kế toán', 'nhân sự', 'tài chính', 'bảng lương', 'xem bảng lương nhân viên', 'kho hàng', 'hóa đơn', 'đề nghị thanh toán', 'sổ sách kế toán', 'chấm công', 'quản lý chi phí'],
};
export function appExamples(label: string, id: string) {
  const name = normalizeSearchText(label + ' ' + id).replace(/_/g, ' ');
  const key = name.match(/\b(gis|erp)\b/)?.[1] as keyof typeof examples | undefined;
  return [id, ...(key ? [key, 'openviet' + key, ...examples[key]] : [])];
}

const normalize = (s: string) => normalizeSearchText(s).replace(/[^a-z0-9]+/g, ' ').trim();
const simplify = (s: string) => normalize(s)
  .replace(/\bcho ung dung\b/g, 'marketplace')
  .replace(/\b(?:toi muon|toi can|cho toi|cho minh|giup toi|giup minh|dum toi|dua toi|dan toi|chuyen toi|di den|chuyen den|chuyen qua|chuyen sang|hay|lam on|vui long|vao|mo|xem|tim|den|sang|qua|open|show|go to|switch to|ung dung|phan he|app|nhe|voi|di|giup|toi|minh|can|muon)\b/g, ' ')
  .replace(/ +/g, ' ').trim();

function features(text: string) {
  const words = text.split(' ').filter(Boolean);
  return new Set([...words, ...words.slice(1).map((word, i) => words[i] + ' ' + word)]);
}

export interface Destination {
  id: string;
  label: string;
  group: string;
  external: boolean;
}

// Sparse TF-IDF nearest-neighbour classifier. Fit on the active organization's
// labels and short example utterances. Never persist queries or send them off-device.
export function trainNavigator(commands: WorkbenchCommand[]) {
  const targets: Destination[] = [];
  const samples: { target: Destination; text: string; terms: Set<string>; name: boolean }[] = [];
  const counts = new Map<string, number>();
  for (const cmd of commands) {
    const nav = cmd.navigation;
    if (!nav) continue;
    const target = { id: cmd.id, label: nav.label, group: cmd.group, external: !!nav.external };
    targets.push(target);
    for (const text of new Set([nav.label, ...nav.examples].map(simplify))) {
      if (!text) continue;
      const terms = features(text);
      for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);
      samples.push({ target, text, terms, name: text === simplify(nav.label) });
    }
  }
  const weight = (term: string) => (1 + Math.log((samples.length + 1) / ((counts.get(term) ?? 0) + 1))) ** 2;
  const norm = (terms: Set<string>) => Math.sqrt([...terms].reduce((sum, t) => sum + weight(t), 0));
  const corpus = samples.map(row => ({ ...row, length: norm(row.terms) }));
  function predict(input: string): { options: Destination[]; automatic: boolean; message?: string } {
    const raw = normalize(input);
    const text = simplify(input).replace(/^(?:chuyen )?tu (erp|gis) (erp|gis)$/, '$2');
    if (/[:/\\@]/.test(input) || /\b(?:khong|dung mo|dung chuyen|dung vao|huy|xoa|sua|them|ghi|gui|duyet|luu|tao|cai dat|go cai|tat|delete|remove|install|cancel|invite|pay)\b/.test(raw)) {
      return { options: [], automatic: false, message: 'Tôi chỉ mở ứng dụng và màn hình. Không có dữ liệu nào được thay đổi.' };
    }
    if (!text) return { options: [], automatic: false, message: 'Bạn muốn mở ứng dụng nào?' };
    const terms = features(text);
    const length = norm(terms);
    const scores = new Map<Destination, number>();
    for (const row of corpus) {
      let dot = 0;
      for (const term of row.terms) if (terms.has(term)) dot += weight(term);
      if (!dot) continue;
      let score = dot / (length * row.length);
      if (row.name && row.text === text) score = 1.25;
      else if (row.target.id.startsWith('app:') && row.text === text && /^(erp|gis)$/.test(text)) score = 1.25;
      else if ((' ' + text + ' ').includes(' ' + row.text + ' ') && (row.text.includes(' ') || /^(erp|gis)$/.test(row.text))) {
        score = Math.max(score, .76);
      }
      scores.set(row.target, Math.max(score, scores.get(row.target) ?? 0));
    }
    const ranked = [...scores.entries()].filter(([, score]) => score >= .37).sort((a, b) => b[1] - a[1]);
    const best = ranked[0]?.[1] ?? 0;
    const options = ranked.filter(([, score]) => score >= best - .25).slice(0, 5).map(([target]) => target);
    const multiple = /\b(?:va|hoac|hay la|and|or)\b/.test(raw) || /\berp\b/.test(text) && /\bgis\b/.test(text);
    return { options, automatic: !multiple && options.length === 1 && best >= .72 };
  }
  return { targets, predict };
}
