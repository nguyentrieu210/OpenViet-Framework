import { StockLedger } from '../StockPeriod';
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
    { id: 'accounts', title: 'Hệ thống tài khoản', component: props => <AccountingPanel {...props} view="accounts" /> },
    { id: 'journals', title: 'Bút toán nhật ký', component: props => <AccountingPanel {...props} view="journals" />, initiallyClosed: true },
    { id: 'financial', title: 'Báo cáo tài chính', initiallyClosed: true, component: props => <AccountingPanel {...props} view="financial" /> },
    { id: 'trial-balance', title: 'Bảng cân đối phát sinh', component: props => <AccountingPanel {...props} view="trial-balance" />, initiallyClosed: true },
    { id: 'stock-ledger', title: 'Đối chiếu kho và sổ cái', component: StockLedger, initiallyClosed: true },
    { id: 'ledger', title: 'Sổ cái tài khoản', component: props => <AccountingPanel {...props} view="ledger" />, initiallyClosed: true },
  ],
};
