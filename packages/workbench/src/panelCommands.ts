import type { CommandRegistry, WorkbenchCommand } from "./registries";

type PanelCommand = Omit<WorkbenchCommand, "id" | "group" | "run"> & {
  panel: string;
  tabTitle: string;
};

const panels: PanelCommand[] = [
  {
    panel: "doctype-builder", tabTitle: "DocType Builder",
    title: "DocType Builder (Runtime Schema)",
    subtitle: "Tạo/Sửa DocType tùy chỉnh theo tenant (Admin) và import Frappe JSON",
    keywords: ["builder", "schema", "doctype", "custom", "openapi", "studio", "frappe"],
  },
  {
    panel: "permissions", tabTitle: "Phân quyền RBAC",
    title: "Phân quyền RBAC & Field-Level",
    subtitle: "Quản trị quyền theo DocType, ẩn trường và chỉ đọc theo vai trò",
    keywords: ["rbac", "permission", "phan quyen", "field", "security", "cedar"],
  },
  {
    panel: "data-operations", tabTitle: "Tác vụ dữ liệu",
    title: "Tác vụ dữ liệu lớn",
    subtitle: "Nhập, xuất và báo cáo chạy nền; tiếp tục sau gián đoạn, xem tiến độ và lỗi từng dòng",
    keywords: ["import", "export", "background", "nhap", "xuat", "du lieu", "csv", "xlsx"],
  },
  {
    panel: "reports", tabTitle: "Báo cáo & Dashboard",
    navigation: { label: "Báo cáo", examples: ["dashboard", "thống kê", "biểu đồ"] },
    title: "Report & Dashboard Builder (SPEC 009)",
    subtitle: "Truy vấn động, nhóm/tổng hợp Decimal, biểu đồ và xuất CSV theo DocType",
    keywords: ["report", "dashboard", "bao cao", "csv", "chart", "analytics"],
  },
  {
    panel: "workflow-designer", tabTitle: "Workflow Designer",
    title: "Visual Workflow Designer (SPEC 008)",
    subtitle: "Thiết kế trực quan trạng thái, chuyển bước và vai trò phê duyệt",
    keywords: ["workflow", "designer", "quy trinh", "state", "transition", "approval"],
  },
  {
    panel: "notifications-jobs", tabTitle: "Thông báo & Jobs",
    navigation: { label: "Thông báo", examples: ["thông báo mới", "tin nhắn", "notification"] },
    title: "Notification Center & Background Jobs",
    subtitle: "Xem thông báo cá nhân và quản lý hàng đợi tác vụ nền của tenant",
    keywords: ["notification", "thong bao", "job", "queue", "worker", "background"],
  },
  {
    panel: "plugins", tabTitle: "Plugin Manager",
    title: "Wasmtime Plugin Manager (SPEC 019)",
    subtitle: "Xem capability và chạy thử hook plugin WebAssembly trong sandbox",
    keywords: ["plugin", "wasm", "wasmtime", "sandbox", "extension"],
  },
  {
    panel: "platform-admin", tabTitle: "Quản trị nền tảng",
    title: "Quản trị nền tảng (Identity, Apps & Backup)",
    subtitle: "Quản lý người dùng & vai trò, cài đặt/nâng cấp ứng dụng và sao lưu/khôi phục SHA-256",
    keywords: ["admin", "user", "identity", "app", "install", "upgrade", "backup", "restore"],
  },
  {
    panel: "outbox", tabTitle: "Outbox Events",
    title: "Outbox Events Inspector",
    subtitle: "Xem các sự kiện transactional outbox của tenant (yêu cầu admin)",
    keywords: ["outbox", "events", "su kien", "queue", "audit"],
  },
];

export function registerPanelCommands(
  registry: CommandRegistry,
  openPanel: (id: string, title: string, component: string) => void,
) {
  for (const { panel, tabTitle, ...command } of panels) {
    registry.register({
      ...command,
      id: `workbench:${panel}`,
      group: "Workbench",
      run: () => openPanel(panel, tabTitle, panel),
    });
  }
}
