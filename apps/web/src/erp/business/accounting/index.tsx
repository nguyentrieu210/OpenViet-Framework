import { IconBook } from '@arco-design/web-react/icon';
import { AccountingPanel, AccountingProvider, AccountingToolbar } from './AccountingPanel';
import type { BusinessApp } from '../definition';

export const accounting: BusinessApp = {
  id: 'accounting', icon: IconBook, title: 'Kế toán & Sổ cái',
  summary: 'Tài khoản, nhật ký, sổ cái, báo cáo tài chính và kết chuyển cuối kỳ.',
  keywords: ['kế toán', 'ghi sổ', 'kết chuyển', 'báo cáo tài chính', 'accounting', 'gl'],
  provider: AccountingProvider,
  toolbar: AccountingToolbar,
  panels: [
    { id: 'accounts', title: 'Hệ thống tài khoản', component: () => <AccountingPanel view="accounts" /> },
    { id: 'journals', title: 'Bút toán nhật ký', component: () => <AccountingPanel view="journals" />,
      placement: { relativeTo: 'accounts', direction: 'within' } },
    { id: 'financial', title: 'Báo cáo tài chính', initiallyClosed: true, component: () => <AccountingPanel view="financial" /> },
    { id: 'trial-balance', title: 'Bảng cân đối phát sinh', component: () => <AccountingPanel view="trial-balance" />,
      placement: { relativeTo: 'accounts', direction: 'within' } },
    { id: 'ledger', title: 'Sổ cái tài khoản', component: () => <AccountingPanel view="ledger" />,
      placement: { relativeTo: 'trial-balance', direction: 'within' } },
  ],
};
