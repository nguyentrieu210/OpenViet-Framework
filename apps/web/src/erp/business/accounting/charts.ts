import type {AccountType} from './types';

// Level-one codes. Short display names can be reviewed before creation.
// Account 4212 is a separate opt-in child of 421 for the current year's result.
const common:Record<string,string>={
  111:'Tiền mặt',121:'Chứng khoán kinh doanh',128:'Đầu tư giữ đến đáo hạn',
  131:'Phải thu khách hàng',133:'Thuế GTGT được khấu trừ',136:'Phải thu nội bộ',138:'Phải thu khác',
  141:'Tạm ứng',151:'Hàng mua đang đi đường',152:'Nguyên liệu, vật liệu',153:'Công cụ, dụng cụ',
  154:'Chi phí sản xuất, kinh doanh dở dang',156:'Hàng hóa',157:'Hàng gửi bán',
  214:'Hao mòn tài sản cố định',217:'Bất động sản đầu tư',229:'Dự phòng tổn thất tài sản',
  241:'Xây dựng cơ bản dở dang',331:'Phải trả người bán',333:'Thuế và khoản phải nộp Nhà nước',
  334:'Phải trả người lao động',335:'Chi phí phải trả',336:'Phải trả nội bộ',338:'Phải trả, phải nộp khác',
  341:'Vay và nợ thuê tài chính',352:'Dự phòng phải trả',353:'Quỹ khen thưởng, phúc lợi',
  356:'Quỹ phát triển khoa học và công nghệ',411:'Vốn đầu tư của chủ sở hữu',413:'Chênh lệch tỷ giá',
  421:'Lợi nhuận sau thuế chưa phân phối',511:'Doanh thu bán hàng và dịch vụ',515:'Doanh thu tài chính',
  632:'Giá vốn hàng bán',635:'Chi phí tài chính',711:'Thu nhập khác',811:'Chi phí khác',
  821:'Chi phí thuế TNDN',911:'Xác định kết quả kinh doanh',
};
const enterprise={
  ...common,112:'Tiền gửi không kỳ hạn',113:'Tiền đang chuyển',155:'Sản phẩm',
  158:'Nguyên liệu, vật tư tại kho bảo thuế',171:'Mua bán lại trái phiếu Chính phủ',
  211:'Tài sản cố định hữu hình',212:'Tài sản cố định thuê tài chính',213:'Tài sản cố định vô hình',
  215:'Tài sản sinh học',221:'Đầu tư vào công ty con',222:'Đầu tư vào liên doanh, liên kết',
  228:'Đầu tư khác',242:'Chi phí chờ phân bổ',243:'Tài sản thuế thu nhập hoãn lại',244:'Ký quỹ, ký cược',
  332:'Phải trả cổ tức, lợi nhuận',337:'Thanh toán theo tiến độ hợp đồng xây dựng',343:'Trái phiếu phát hành',
  344:'Nhận ký quỹ, ký cược',347:'Thuế thu nhập hoãn lại phải trả',357:'Quỹ bình ổn giá',
  412:'Chênh lệch đánh giá lại tài sản',414:'Quỹ đầu tư phát triển',418:'Quỹ khác thuộc vốn chủ sở hữu',
  419:'Cổ phiếu mua lại của chính mình',521:'Khoản giảm trừ doanh thu',621:'Chi phí nguyên vật liệu trực tiếp',
  622:'Chi phí nhân công trực tiếp',623:'Chi phí sử dụng máy thi công',627:'Chi phí sản xuất chung',
  641:'Chi phí bán hàng',642:'Chi phí quản lý doanh nghiệp',
};
const sme={
  ...common,112:'Tiền gửi ngân hàng',155:'Thành phẩm',211:'Tài sản cố định',228:'Đầu tư góp vốn vào đơn vị khác',
  242:'Chi phí trả trước',418:'Các quỹ thuộc vốn chủ sở hữu',419:'Cổ phiếu quỹ',611:'Mua hàng',
  631:'Giá thành sản xuất',642:'Chi phí quản lý kinh doanh',
};
export const classes={asset:'Tài sản',liability:'Nợ phải trả',equity:'Vốn chủ sở hữu',income:'Thu nhập',expense:'Chi phí',closing:'Kết chuyển'};
const category:Record<string,AccountType>={'1':'asset','2':'asset','3':'liability','4':'equity',
  '5':'income','6':'expense','7':'income','8':'expense','9':'closing'};
export const currentResult={code:'4212',name:'Lợi nhuận sau thuế chưa phân phối năm nay',type:'equity' as const};
function accounts(entries:Record<string,string>) {
  return Object.entries(entries).map(([code,name])=>({code,name,type:category[code[0]] as AccountType|undefined}));
}
export const regimes=[
  {number:'99/2025/TT-BTC',label:'Doanh nghiệp',start:'2026-01-01',rows:accounts(enterprise),
    url:'https://congbao.cdnchinhphu.vn/CongBaoCP/VanBan/2025/10/46529/59634-1-20251565-156699-2025-tt-btc.pdf#page=33'},
  {number:'133/2016/TT-BTC',label:'Doanh nghiệp nhỏ và vừa',start:'2017-01-01',rows:accounts(sme),
    url:'https://vbpl.vn/FileData/TW/Lists/vbpq/Attachments/113560/VanBanGoc_133_2016_TT_BTC%281%29.pdf'},
  {number:'58/2026/TT-BTC',label:'Doanh nghiệp siêu nhỏ',start:'2026-07-01',rows:[],
    url:'https://www.mof.gov.vn/tin-tuc-tai-chinh/tin-chinh-sach-tai-chinh/quy-dinh-moi-ve-che-do-ke-toan-cho-doanh-nghiep-sieu-nho'},
  {number:'152/2025/TT-BTC',label:'Hộ, cá nhân kinh doanh',start:'2026-01-01',rows:[],
    url:'https://vanban.chinhphu.vn/?classid=1&docid=216533&pageid=27160&typegroupid=6'},
];
