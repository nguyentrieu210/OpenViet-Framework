import { IconApps, IconCheckSquare, IconEdit, IconFile, IconSafe } from '@arco-design/web-react/icon';
import type { RegisteredDocType } from '../types';

const demoModules: Record<string, { icon: typeof IconFile; tone: string; summary: string }> = {
  Category: { icon: IconApps, tone: 'violet', summary: 'Phân loại công việc và đề xuất.' },
  Task: { icon: IconCheckSquare, tone: 'blue', summary: 'Theo dõi tiến độ và thời hạn.' },
  ApprovalRequest: { icon: IconSafe, tone: 'teal', summary: 'Lập phiếu và theo dõi phê duyệt.' },
  Note: { icon: IconEdit, tone: 'amber', summary: 'Ghi lại ý tưởng và nội dung cần nhớ.' },
};

export function modulePresentation(doc: RegisteredDocType) {
  if (doc.app === 'demo' && Object.hasOwn(demoModules, doc.name)) return demoModules[doc.name];
  return { icon: doc.is_submittable ? IconSafe : IconFile, tone: doc.is_submittable ? 'teal' : 'blue', summary: doc.description };
}
