import { RelatedActions } from "./RelatedActions";
import { IconBook, IconStorage, IconUserAdd, IconDownload, IconUpload, IconTool, IconDesktop } from '@arco-design/web-react/icon';
import type { BusinessApp } from './definition';
import { OrderActions, MovementActions } from './OrderActions';
import { StockPeriod } from './StockPeriod';
import { StockBalances } from './StockBalances';

export const operations: BusinessApp[] = [
  {
    id: 'payroll', title: 'Tiền lương', icon: IconBook,
    summary: 'Tính lương theo số công, đơn giá, phụ cấp và khấu trừ.', keywords: ['payroll', 'Phiếu lương'],
    documents: [{ app: 'payroll', name: 'PaySlip' }],
    formGroups:{'payroll.PaySlip':[
      {title:'Nhân viên và kỳ lương',fields:['employee','department','period','basis']},
      {title:'Tính lương',fields:['units','rate','allowance','deduction']},
      {title:'Tạm tính',fields:['base','gross','net'],summary:true},
    ]},
  },
  {
    id: 'inventory', title: 'Kho', icon: IconStorage, recordActions: MovementActions,
    panels: [
      { id: 'stock-balances', title: 'Tồn kho', component: StockBalances },
      { id: 'stock-period', title: 'Nhập xuất tồn', component: StockPeriod, initiallyClosed: true },
    ],
    summary: 'Quản lý kho, hàng hóa, nhập và xuất vật tư.', keywords: ['inventory', 'Kho hàng', 'Hàng hóa và vật tư', 'Phiếu nhập xuất'],
    documents: [{ app: 'inventory', name: 'Warehouse' }, { app: 'inventory', name: 'Item' }, { app: 'inventory', name: 'StockMovement' }],
  },
  {
    id: 'crm', title: 'Khách hàng', icon: IconUserAdd, recordActions: RelatedActions,
    summary: 'Quản lý khách hàng, cơ hội bán hàng và lịch liên hệ.', keywords: ['crm', 'Khách hàng', 'Cơ hội bán hàng', 'Lịch sử liên hệ'],
    documents: [{ app: 'crm', name: 'Customer' }, { app: 'crm', name: 'Opportunity' }, { app: 'crm', name: 'ContactLog' }],
  },
  {
    id: 'purchasing', title: 'Mua hàng', icon: IconDownload, recordActions: OrderActions,
    summary: 'Quản lý nhà cung cấp, đơn mua và hạn giao hàng.', keywords: ['purchasing', 'Nhà cung cấp', 'Đơn mua hàng'],
    documents: [{ app: 'purchasing', name: 'Supplier' }, { app: 'purchasing', name: 'PurchaseOrder' }],
  },
  {
    id: 'sales', title: 'Bán hàng', icon: IconUpload, recordActions: OrderActions,
    summary: 'Lập báo giá và đơn bán theo khách hàng, hàng hóa và kho.', keywords: ['sales', 'Báo giá', 'Đơn bán hàng'],
    documents: [{ app: 'sales', name: 'Quotation' }, { app: 'sales', name: 'SalesOrder' }],
  },
  {
    id: 'manufacturing', title: 'Sản xuất', icon: IconTool, recordActions: RelatedActions,
    summary: 'Theo dõi định mức nguyên liệu, lệnh sản xuất và sản lượng.', keywords: ['manufacturing', 'Định mức nguyên liệu', 'Lệnh sản xuất', 'Báo cáo sản lượng'],
    documents: [{ app: 'manufacturing', name: 'MaterialRequirement' }, { app: 'manufacturing', name: 'WorkOrder' }, { app: 'manufacturing', name: 'ProductionReceipt' }],
  },
  {
    id: 'assets', title: 'Tài sản cố định', icon: IconDesktop, recordActions: RelatedActions,
    summary: 'Theo dõi nguyên giá, giá trị còn lại và bàn giao tài sản.', keywords: ['assets', 'Thẻ tài sản', 'Bàn giao tài sản'],
    documents: [{ app: 'assets', name: 'FixedAsset' }, { app: 'assets', name: 'AssetTransfer' }],
  },
];
