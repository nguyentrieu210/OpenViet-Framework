import framework from '../brand/city.webp';
import frameworkSmall from '../brand/responsive/city-240.webp';
import frameworkMedium from '../brand/responsive/city-960.webp';
import gis from '../brand/terrain.webp';
import gisSmall from '../brand/responsive/terrain-240.webp';
import gisMedium from '../brand/responsive/terrain-960.webp';
import cloud from '../brand/storage.webp';
import cloudSmall from '../brand/responsive/storage-240.webp';
import cloudMedium from '../brand/responsive/storage-960.webp';
import erp from '../brand/enterprise.webp';
import erpSmall from '../brand/responsive/enterprise-240.webp';
import erpMedium from '../brand/responsive/enterprise-960.webp';
import flycam from '../brand/field.webp';
import flycamSmall from '../brand/responsive/field-240.webp';
import flycamMedium from '../brand/responsive/field-960.webp';
import cad from '../brand/studio.webp';
import cadSmall from '../brand/responsive/studio-240.webp';
import cadMedium from '../brand/responsive/studio-960.webp';
import ai from '../brand/intelligence.webp';
import aiSmall from '../brand/responsive/intelligence-240.webp';
import aiMedium from '../brand/responsive/intelligence-960.webp';
import viewer from '../brand/point-cloud.webp';
import viewerSmall from '../brand/responsive/point-cloud-240.webp';
import viewerMedium from '../brand/responsive/point-cloud-960.webp';
import server from '../brand/server.webp';
import serverSmall from '../brand/responsive/server-240.webp';
import serverMedium from '../brand/responsive/server-960.webp';
import website from '../brand/website.svg?url';
import { gisServerId } from '../ServiceApps';
import { erpModules } from './ErpModules';

export type StoreProduct = {
  id: string;
  title: string;
  caption: string;
  image: string;
  thumbnail: string;
  srcSet: string;
  aspect: number;
  features: [string, string][];
  note?: string;
};

function images(image: string, thumbnail: string, medium: string, width: number) {
  return { image, thumbnail, srcSet: medium + ' 960w, ' + image + ' ' + width + 'w' };
}

export const websiteProduct: StoreProduct = {
  id: 'website', title: 'Website & Portal', caption: 'Trang web, bài viết và biểu mẫu',
  image: website, thumbnail: website, srcSet: website + ' 1200w', aspect: 2,
  features: [
    ['Thiết kế trang', 'Ghép các khối nội dung, xem trước từng thay đổi và xuất bản khi trang đã sẵn sàng.'],
    ['Bài viết', 'Soạn bài viết và lưu bản nháp trước khi đăng lên website của tổ chức.'],
    ['Biểu mẫu', 'Tạo biểu mẫu trực tuyến để khách hàng gửi thông tin.'],
    ['Cổng khách hàng', 'Chọn nội dung và ứng dụng liên kết cho từng nhóm người dùng.'],
    ['Giao diện và menu', 'Đặt màu thương hiệu, trang chủ và các mục điều hướng.'],
  ],
  note: 'Quản trị viên tổ chức có thể mở trình biên tập ngay trong Framework.',
};

// A single product record supplies its hero, secondary cards, search index and detail view.
export const promos: StoreProduct[] = [
  {
    id: 'framework', title: 'OpenViệt Framework', ...images(framework, frameworkSmall, frameworkMedium, 1774), aspect: 2, caption: 'Một không gian cho mọi ứng dụng',
    features: [
      ['Không gian làm việc', 'Chuyển giữa ERP và GIS, giữ nguyên các tab, chia đôi màn hình và lưu bố cục.'],
      ['Tổ chức và phân quyền', 'Thiết lập công ty, chi nhánh, phòng ban và nhóm. Giới hạn dữ liệu theo vai trò và đơn vị.'],
      ['Thiết kế biểu mẫu', 'Tạo loại chứng từ trong Studio, thêm trường dữ liệu, bảng con và liên kết giữa các phiếu.'],
      ['Quy trình xử lý', 'Thiết lập trạng thái và bước chuyển. Theo dõi phiếu cần duyệt, việc được giao và thông báo.'],
      ['Dữ liệu và báo cáo', 'Nhập dữ liệu, lọc danh sách, mở báo cáo và xuất dữ liệu theo quyền.'],
      ['Ứng dụng và lệnh', 'Quản lý ứng dụng của tổ chức. Nhấn Ctrl + K để tìm lệnh hoặc mở nhanh một màn hình.'],
    ],
  },
  {
    id: 'openviet_gis', title: 'OpenViệt GIS', ...images(gis, gisSmall, gisMedium, 1774), aspect: 2, caption: 'Bản đồ, ranh thửa và khảo sát',
    features: [
      ['Dự án và lớp dữ liệu', 'Tạo dự án, khai báo lớp điểm, đường hoặc vùng và chọn kiểu dữ liệu cho từng thuộc tính.'],
      ['Hiển thị bản đồ', 'Bật tắt lớp, đổi màu, di chuyển đến đối tượng hoặc xem toàn bộ dữ liệu đã tải.'],
      ['Vẽ ranh giới', 'Đặt mốc trên bản đồ, nối các đỉnh thành đường hoặc khép kín một lô đất. Có thể nhập tọa độ WGS 84.'],
      ['Bảng thuộc tính', 'Tìm và chọn đối tượng trong bảng để xem vị trí, chỉnh thuộc tính và lưu thay đổi.'],
      ['Cập nhật hình học', 'Sửa hình học đơn trên lớp EPSG:4326 được hỗ trợ. Kiểm tra thay đổi trước khi lưu hoặc xác nhận xóa.'],
      ['Bố cục dự án', 'Đặt bản đồ, danh sách lớp, bảng dữ liệu và thuộc tính cạnh nhau. Lưu bố cục riêng theo dự án.'],
    ],
  },
  {
    id: 'cloud', title: 'OpenViệt Cloud', ...images(cloud, cloudSmall, cloudMedium, 1860), aspect: 1860/846, caption: 'Kho tệp dùng chung của tổ chức',
    features: [
      ['Kho lưu trữ', 'Xem các kho được cấp, phân biệt hệ thống tệp và kho S3, nhận biết kho mặc định của tổ chức.'],
      ['Tải tệp lên', 'Chọn phiếu cần đính kèm và nơi lưu. Kho mặc định có thể được cấu hình theo ứng dụng hoặc tổ chức.'],
      ['Tra cứu hồ sơ', 'Tìm tệp theo tên, duyệt tệp gần đây, kiểm tra dung lượng, người tải lên và ngày tạo.'],
      ['Xem trước và mở phiếu', 'Xem nội dung tệp được hỗ trợ và trở về chứng từ gốc theo quyền đọc phiếu.'],
      ['Chuyển ảnh sang GIS', 'Chọn ảnh TIFF phù hợp để xuất bản bản đồ hoặc mở kho ảnh của dự án khi GIS Server sẵn sàng.'],
    ],
  },
  {
    id: 'openviet_erp', title: 'OpenViệt ERP', ...images(erp, erpSmall, erpMedium, 1860), aspect: 1860/846,
    caption: erpModules.length + ' phân hệ quản trị doanh nghiệp', features: [],
    note: 'Các phân hệ sử dụng được phụ thuộc vào cấu hình và quyền của từng tổ chức.',
  },
  {
    id: 'openviet_flycam', title: 'OpenViệt Flycam', ...images(flycam, flycamSmall, flycamMedium, 1672), aspect: 1672/941, caption: 'Đưa ảnh khảo sát lên bản đồ',
    features: [
      ['Chuẩn bị ảnh', 'Dùng ảnh trực giao GeoTIFF đã ghép và gắn tọa độ. Quy trình này bắt đầu từ ảnh đã xử lý.'],
      ['Chọn dự án', 'Từ Cloud, chọn Tải ảnh flycam hoặc mở Kho ảnh GIS rồi chọn dự án nhận ảnh.'],
      ['Tải ảnh lớn', 'Khi kho ảnh hỗ trợ tải phân đoạn, có thể dùng BigTIFF, theo dõi tiến độ và tiếp tục phiên tải bị gián đoạn.'],
      ['Xuất bản lớp ảnh', 'Chọn ảnh đã tải và cấu hình hiển thị RGB hoặc một kênh để đưa lên bản đồ.'],
      ['Xem kết quả 3D', 'Nếu đã có đám mây điểm PLY từ khảo sát, mở tệp đó trong OpenViệt 3D.'],
    ],
    note: 'Mở từ OpenViệt Cloud. Cần kết nối GIS Server. Tải phân đoạn hiện dành cho môi trường thử nghiệm có cấu hình kho ảnh.',
  },
  {
    id: 'openviet_cad', title: 'OpenViệt CAD', ...images(cad, cadSmall, cadMedium, 1672), aspect: 1672/941, caption: 'Bản vẽ kỹ thuật và dựng hình 3D',
    features: [
      ['Bản vẽ DWG và DXF', 'Mở, chỉnh sửa và lưu bản vẽ kỹ thuật. Có thể mở tệp sao lưu BAK.'],
      ['Vẽ chính xác', 'Vẽ đoạn thẳng, đa tuyến, đường cong và mặt cắt. Bắt điểm để căn các đối tượng với nhau.'],
      ['Tổ chức bản vẽ', 'Quản lý lớp, khối và tham chiếu ngoài để dùng lại các chi tiết thiết kế.'],
      ['Hồ sơ kỹ thuật', 'Thêm chữ, đường kích thước, chú dẫn, bảng và dung sai. Sắp xếp khung nhìn trên trang bố trí.'],
      ['Dựng khối', 'Đùn hoặc xoay biên dạng, tạo khối theo đường dẫn, hợp và trừ khối. Chuyển giữa góc nhìn trực giao và phối cảnh.'],
    ],
  },
  {
    id: 'assistant', title: 'OpenViệt AI', ...images(ai, aiSmall, aiMedium, 1774), aspect: 2, caption: 'Trợ lý cho ứng dụng và dữ liệu',
    features: [
      ['Tìm và điều hướng', 'Dùng tiếng Việt để tìm phân hệ, mở màn hình nghiệp vụ hoặc tra cứu tệp trong Cloud theo quyền.'],
      ['Hội thoại có hình ảnh', 'Đính kèm tối đa ba ảnh mỗi lượt để đặt câu hỏi về nội dung cần xem.'],
      ['Hỏi về bảng dữ liệu', 'Chọn các ô trong một cột, kiểm tra vùng dữ liệu rồi yêu cầu phân tích hoặc tóm tắt.'],
      ['Rà soát đề xuất', 'Xem đề xuất sửa cột văn bản trước khi áp dụng vào bản nháp. Người dùng quyết định khi nào lưu phiếu.'],
      ['Xuất tài liệu', 'Tạo tệp XLSX, CSV, PDF, DOCX hoặc PPTX từ vùng chọn. Có thể tải cả bộ dưới dạng ZIP.'],
    ],
    note: 'Tính năng dùng mô hình AI phụ thuộc vào kết nối cá nhân hoặc nguồn do tổ chức cấp.',
  },
  {
    id: 'openviet_3d', title: 'OpenViệt 3D', ...images(viewer, viewerSmall, viewerMedium, 1860), aspect: 1860/845, caption: 'Mô hình và đám mây điểm',
    features: [
      ['Tệp cục bộ', 'Mở mô hình PLY, STL hoặc OBJ ngay trên máy, tối đa 64 MiB mỗi tệp.'],
      ['Đám mây điểm', 'Xem dữ liệu điểm khảo sát từ tệp PLY hoặc kiểm tra bề mặt mô hình dạng lưới tam giác.'],
      ['Điều hướng', 'Kéo để xoay, cuộn để thu phóng và kéo bằng chuột phải để dịch khung nhìn.'],
      ['Góc nhìn', 'Đưa mô hình về toàn cảnh, nhìn từ trên hoặc bật khung lưới để kiểm tra cấu trúc bề mặt.'],
    ],
    note: 'Trình xem dùng trục Z hướng lên. Dữ liệu giữ nguyên hệ tọa độ của tệp.',
  },
  {
    id: gisServerId, title: 'OpenViệt GIS Server', ...images(server, serverSmall, serverMedium, 1860), aspect: 1860/845, caption: 'Xuất bản và phân phối lớp bản đồ',
    features: [
      ['Kho ảnh dự án', 'Tiếp nhận ảnh GeoTIFF đã gắn tọa độ, quản lý bản gốc và chọn ảnh nguồn để xuất bản.'],
      ['Tạo lớp bản đồ', 'Chọn chế độ RGB hoặc một kênh. Kiểm tra kết quả xuất bản trong danh mục lớp.'],
      ['Phân phối dữ liệu', 'Lấy đường dẫn ô bản đồ XYZ và thông tin TileJSON để kết nối lớp với ứng dụng bản đồ.'],
      ['Tối ưu ảnh lớn', 'Với kho thử nghiệm đã bật hỗ trợ, lưu các ô WebP không mất dữ liệu trong gói PMTiles riêng tư và giữ lớp PNG dự phòng.'],
    ],
  },
  websiteProduct,
];

export const productById = new Map(promos.map(item => [item.id, item]));
