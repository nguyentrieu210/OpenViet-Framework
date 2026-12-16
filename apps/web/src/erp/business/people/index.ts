import { RelatedActions } from "../RelatedActions";
import { IconUserGroup } from '@arco-design/web-react/icon';
import type { BusinessApp } from '../definition';

export const people: BusinessApp = {
  id: 'people', icon: IconUserGroup, title: 'Nhân sự', recordActions: RelatedActions,
  summary: 'Chi nhánh, phòng ban, chức danh và hồ sơ nhân viên.',
  keywords: ['nhân viên', 'phòng ban', 'chức danh', 'chi nhánh', 'hr'],
  documents: [{ app: 'erp_core', name: 'Employee' }, { app: 'erp_core', name: 'Department' },
    { app: 'erp_core', name: 'Branch' }, { app: 'erp_core', name: 'JobTitle' }],
};
