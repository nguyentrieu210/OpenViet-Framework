import { IconZoomIn, IconBook, IconUserGroup, IconCalendar, IconFile, IconCompass, IconEdit, IconSchedule, IconArchive, IconUserAdd, IconTag, IconArrowRise, IconSettings, IconDesktop } from '@arco-design/web-react/icon';
// Public product copy. The ERP service determines which workspaces a tenant can use.
export const erpModules = [
  { id: 'accounting', icon: IconBook, category: 'Tài chính', tone: 'openviet_erp', kind: 'ledger', title: 'Kế toán & Sổ cái', detail: 'Hệ thống tài khoản, bút toán nhật ký, bảng cân đối phát sinh và sổ cái theo tài khoản. Xuất báo cáo CSV.' },
  { id: 'people', icon: IconUserGroup, category: 'Hồ sơ nhân viên', tone: 'openviet_gis', kind: 'people', title: 'Nhân sự', detail: 'Lập danh mục phòng ban, quản lý hồ sơ nhân viên và tra cứu đơn vị công tác.' },
  { id: 'attendance', icon: IconCalendar, category: 'Quản lý thời gian', tone: 'openviet_cad', kind: 'calendar', title: 'Chấm công và nghỉ phép', detail: 'Ghi nhận nhật ký chấm công, lập đơn nghỉ phép và theo dõi từng nhân viên.' },
  { id: 'expenses', icon: IconFile, category: 'Chi phí và phê duyệt', tone: 'assistant', kind: 'payment', title: 'Đề nghị thanh toán', detail: 'Khai báo khoản chi, gửi đề nghị thanh toán và theo dõi kết quả phê duyệt.' },
  { id: 'gis-expenses', icon: IconCompass, category: 'Chi phí dự án', tone: 'openviet_flycam', kind: 'survey', title: 'Chi khảo sát GIS', detail: 'Liên kết phiếu với dự án GIS, duyệt chi khảo sát và xem chi phí đã ghi sổ trên bản đồ.' },
  { id: 'digital-office', icon: IconEdit, category: 'Văn bản và chữ ký', tone: 'cloud', kind: 'office', title: 'Văn phòng số', detail: 'Quản lý văn bản đến và đi, trình duyệt, ký trên PDF và giao việc từ biên bản họp.' },
  { id: 'payroll', icon: IconSchedule, category: 'Lương và phụ cấp', tone: 'openviet_3d', kind: 'payslip', title: 'Tiền lương', detail: 'Tính phiếu lương theo kỳ từ số công, đơn giá, phụ cấp và khấu trừ. Trình duyệt phiếu lương.' },
  { id: 'inventory', icon: IconArchive, category: 'Hàng hóa và vật tư', tone: 'openviet_gis_server', kind: 'stock', title: 'Kho', detail: 'Lập danh mục kho, mặt hàng và phiếu nhập xuất. Xem tồn kho theo vật tư.' },
  { id: 'crm', icon: IconUserAdd, category: 'Quan hệ khách hàng', tone: 'openviet_gis', kind: 'crm', title: 'Khách hàng', detail: 'Quản lý hồ sơ khách hàng, cơ hội bán hàng và lịch sử liên hệ trong CRM.' },
  { id: 'purchasing', icon: IconTag, category: 'Đơn mua', tone: 'openviet_cad', kind: 'purchase', title: 'Mua hàng', detail: 'Theo dõi nhà cung cấp, đơn mua, thời hạn giao hàng và phê duyệt đơn.' },
  { id: 'sales', icon: IconArrowRise, category: 'Báo giá và đơn bán', tone: 'openviet_erp', kind: 'sales', title: 'Bán hàng', detail: 'Lập báo giá và đơn bán, chọn khách hàng, mặt hàng và kho xuất.' },
  { id: 'manufacturing', icon: IconSettings, category: 'Định mức và sản lượng', tone: 'openviet_3d', kind: 'production', title: 'Sản xuất', detail: 'Khai báo định mức vật tư, lập lệnh sản xuất và ghi nhận sản lượng hoàn thành.' },
  { id: 'assets', icon: IconDesktop, category: 'Khấu hao và bàn giao', tone: 'assistant', kind: 'asset', title: 'Tài sản cố định', detail: 'Theo dõi nguyên giá, khấu hao lũy kế, giá trị còn lại và bàn giao tài sản cho nhân viên.' },
] as const;

export type ErpKind = typeof erpModules[number]['kind'];

// The hosted suite owns these legacy document namespaces. Their raw app
// tiles would bypass the company-aware launcher and appear twice.
const legacyApps=new Set<string>(['erp_core','hrm','digital_office',...erpModules.map(entry=>entry.id)]);
export const isErpApp=(id:string)=>legacyApps.has(id);

export type ErpEntry = typeof erpModules[number];
export const moduleUrl=(id:string)=>'/app?'+new URLSearchParams({app:'openviet_erp',module:id});
export const moduleEntry=(id?:string)=>erpModules.find(entry=>entry.id===id);

export function ErpModules({ highlight, preview, choose }: { highlight?: string; preview: (title:string)=>void; choose:(entry:ErpEntry)=>void }) {
  return <div className="ovf-erp-modules">
    <section><ul>{erpModules.map(entry=>
      <li key={entry.id} data-highlight={entry.title===highlight}>
        <button type="button" onClick={()=>choose(entry)}>
          <strong>{entry.title}</strong>{entry.detail}
        </button>
        <button type="button" className="erp-zoom" onClick={()=>preview(entry.title)} aria-label={'Phóng to · '+entry.title}><IconZoomIn /></button>
      </li>
    )}</ul></section>
  </div>;
}
