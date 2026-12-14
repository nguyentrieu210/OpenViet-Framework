// Keep local trading partners first. The browser's CLDR catalogue supplies the
// remaining currencies and their Vietnamese names without a remote lookup.
const common='VND USD EUR JPY CNY GBP KRW THB SGD AUD CAD HKD TWD CHF INR MYR IDR LAK KHR PHP NZD AED'.split(' ');
const names=new Intl.DisplayNames('vi',{type:'currency'});
export const currencies=[...new Set([...common,...Intl.supportedValuesOf('currency')])].map(value=>({
  value,label:value,hint:names.of(value)??value,
  aliases:({VND:'đồng vnđ ₫',USD:'đô la mỹ dollar $',CNY:'nhân dân tệ RMB',JPY:'yên nhật ¥',EUR:'€ euro'} as Record<string,string>)[value],
}));

// Units are identifiers, not conversion factors. In particular, a carton, roll,
// regional land measure or load has no universal ratio to the base unit.
const measures=[
  ['kg','Kilôgam','ký kg cân ki lô gam'],['g','Gam','gram'],['mg','Miligam'],['µg','Microgam','ug'],
  ['tấn','Tấn','t tonne'],['tạ','Tạ'],['yến','Yến'],['lạng','Lạng'],['lb','Pound'],['oz','Ounce'],
  ['L','Lít','lit l litre'],['mL','Mililít','ml mi li lit'],['cL','Centilít'],['dL','Đềxilít'],
  ['m³','Mét khối','m3 khối'],['dm³','Đềximét khối','dm3'],['cm³','Xentimét khối','cm3 cc'],['mm³','Milimét khối','mm3'],
  ['m','Mét'],['mm','Milimét'],['cm','Xentimét'],['dm','Đềximét'],['km','Kilômét'],['µm','Micromét','um'],
  ['in','Inch'],['ft','Foot','feet'],['yd','Yard'],['m²','Mét vuông','m2'],['cm²','Xentimét vuông','cm2'],
  ['mm²','Milimét vuông','mm2'],['dm²','Đềximét vuông','dm2'],['km²','Kilômét vuông','km2'],['ha','Héc-ta','hecta'],
  ['kWh','Điện năng','số điện'],['kW','Kilowatt'],['W','Watt'],['kVA','Kilô vôn ampe'],['Ah','Ampe giờ'],
  ['mét dài','Mét dài','md'],['mét tới','Mét tới'],['tấn.km','Tấn kilômét'],['giờ máy','Giờ máy'],
  ['cái','Cái','chiếc pcs piece'],['bộ','Bộ','set'],['đôi','Đôi','pair'],['thùng','Thùng','carton'],
  ['pallet','Pallet','pa lét'],['kiện','Kiện','package'],['hộp','Hộp','box'],['bao','Bao','bag'],
];
const counts=[
  'chiếc bộ_chi_tiết cặp tá chục trăm nghìn triệu lô mẻ đợt nhóm bộ_sản_phẩm đơn_vị sản_phẩm mã mẫu phần',
  'gói túi bịch bọc bao_tải bao_xi_măng vỉ lốc chai lọ hũ lon hộp_giấy hộp_nhựa can bình bồn phuy xô thùng_phuy két sọt rổ khay giỏ bó bành cuộn xấp ram tập quyển cuốn tờ tem nhãn',
  'tấm miếng lát thanh cây đoạn sợi dây ống khúc trụ cột viên cục khối bánh bao_kiện kiện_hàng container xe chuyến toa',
  'con đàn giống cây_giống gốc chậu bầu bụi hom củ hạt quả trái nải buồng chùm cành bông luống khóm sào công mẫu_đất',
  'liều ống_tiêm tuýp vỉ_thuốc giọt nang lọ_thuốc chỉ lượng cây_vàng phân carat',
  'giây phút giờ ca ngày tuần tháng quý năm công_lao_động ngày_công ca_máy lượt lần suất vé đêm phòng bộ_hồ_sơ hợp_đồng dịch_vụ gói_dịch_vụ',
].join(' ').split(' ').map(s=>s.replaceAll('_',' '));
export const stockUnits=[
  ...measures.map(([value,hint,aliases])=>({value,label:value,hint,aliases})),
  ...counts.map(value=>({value,label:value})),
];
