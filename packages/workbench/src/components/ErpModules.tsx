import { IconZoomIn } from '@arco-design/web-react/icon';
// Public product copy. The ERP service determines which workspaces a tenant can use.
export const erpModules = [
  { kind: 'ledger', title: 'Kế toán & Sổ cái', detail: 'Hệ thống tài khoản, bút toán nhật ký, bảng cân đối phát sinh và sổ cái theo tài khoản. Xuất báo cáo CSV.' },
  { kind: 'people', title: 'Nhân sự', detail: 'Lập danh mục phòng ban, quản lý hồ sơ nhân viên và tra cứu đơn vị công tác.' },
  { kind: 'calendar', title: 'Chấm công và nghỉ phép', detail: 'Ghi nhận nhật ký chấm công, lập đơn nghỉ phép và theo dõi từng nhân viên.' },
  { kind: 'payment', title: 'Đề nghị thanh toán', detail: 'Khai báo khoản chi, gửi đề nghị thanh toán và theo dõi kết quả phê duyệt.' },
  { kind: 'survey', title: 'Chi khảo sát GIS', detail: 'Liên kết phiếu với dự án GIS, duyệt chi khảo sát và xem chi phí đã ghi sổ trên bản đồ.' },
  { kind: 'office', title: 'Văn phòng số', detail: 'Quản lý văn bản đến và đi, trình duyệt, ký trên PDF và giao việc từ biên bản họp.' },
  { kind: 'payslip', title: 'Tiền lương', detail: 'Tính phiếu lương theo kỳ từ số công, đơn giá, phụ cấp và khấu trừ. Trình duyệt phiếu lương.', optional: true },
  { kind: 'stock', title: 'Kho', detail: 'Lập danh mục kho, mặt hàng và phiếu nhập xuất. Xem tồn kho theo vật tư.', optional: true },
  { kind: 'crm', title: 'Khách hàng', detail: 'Quản lý hồ sơ khách hàng, cơ hội bán hàng và lịch sử liên hệ trong CRM.', optional: true },
  { kind: 'purchase', title: 'Mua hàng', detail: 'Theo dõi nhà cung cấp, đơn mua, thời hạn giao hàng và phê duyệt đơn.', optional: true },
  { kind: 'sales', title: 'Bán hàng', detail: 'Lập báo giá và đơn bán, chọn khách hàng, mặt hàng và kho xuất.', optional: true },
  { kind: 'production', title: 'Sản xuất', detail: 'Khai báo định mức vật tư, lập lệnh sản xuất và ghi nhận sản lượng hoàn thành.', optional: true },
  { kind: 'asset', title: 'Tài sản cố định', detail: 'Theo dõi nguyên giá, khấu hao lũy kế, giá trị còn lại và bàn giao tài sản cho nhân viên.', optional: true },
] as const;

export type ErpKind = typeof erpModules[number]['kind'];

export function ErpModules({ highlight, preview }: { highlight?: string; preview: (title: string) => void }) {
  return <div className="ovf-erp-modules">
    {[false, true].map(optional => {
      const modules = erpModules.filter(item => ('optional' in item) === optional);
      return <section key={String(optional)}>
        <h3>{modules.length} phân hệ {optional ? 'tùy chọn' : 'mặc định'}</h3>
        <ul>{modules.map(({title, detail}) =>
          <li key={title} data-highlight={title === highlight}><button type="button" onClick={() => preview(title)} aria-label={'Phóng to · ' + title}>
              <strong>{title} <IconZoomIn /></strong>{detail}
            </button></li>
        )}</ul>
      </section>;
    })}
  </div>;
}
