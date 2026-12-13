import { memo } from 'react';
import type { ErpKind } from './ErpModules';
import './erp-illustration.css';

// Illustrative data only. These previews never request tenant records.
const titles: Record<ErpKind, string> = {
  ledger: 'Sổ cái · Doanh thu', people: 'Sơ đồ phòng ban', calendar: 'Bảng chấm công',
  payment: 'Phiếu thanh toán', survey: 'Chi phí khảo sát', office: 'Văn bản trình ký',
  payslip: 'Phiếu lương', stock: 'Thẻ kho · Vật tư', crm: 'Cơ hội bán hàng',
  purchase: 'Đơn mua hàng', sales: 'Báo giá', production: 'Lệnh sản xuất', asset: 'Khấu hao tài sản',
};

function Rows({rows}: {rows: string[][]}) {
  return <>{rows.map(([label,value],i) =>
    <g key={label} transform={'translate(0 '+(i*40)+')'}>
      <text x="24" y="80">{label}</text>
      <text x="296" y="80" textAnchor="end" fontWeight="600">{value}</text>
      <path d="M24 93H296" stroke="#dce6ef" />
    </g>
  )}</>;
}

function Chart({kind}: {kind: ErpKind}) {
  switch (kind) {
    case 'ledger': return <>
      <text x="24" y="80" fontSize="18" fontWeight="650">128.000.000 đ</text>
      <path stroke="#dae3f4" d="M24 102H296M24 140H296M24 178H296" />
      {[27,42,38,51,66,78].map((h,i) => <g key={i}>
        <rect x={29+i*46} y={178-h} width="28" height={h} rx="5" fill="currentColor" opacity={.48+i*.1}/>
        <text x={43+i*46} y="199" textAnchor="middle">T{i+1}</text>
      </g>)}
    </>;
    case 'people': return <>
      <path d="M160 91V120H62V144M160 120H258V144M160 120V144" fill="none" stroke="currentColor" strokeWidth="2"/>
      {['Ban giám đốc','Kế toán','Nhân sự','Kỹ thuật'].map((name,i) =>
        <g key={name} transform={'translate('+(i ? 62+(i-1)*98 : 160)+' '+(i ? 155 : 73)+')'}>
          <circle r="20" fill="currentColor"/><circle r="6" cy="-5" fill="white"/>
          <path d="M-11 10Q-10 -2 0 0Q10 -2 11 10Z" fill="#fff"/>
          <text y="37" textAnchor="middle">{name}</text>
        </g>)}
    </>;
    case 'calendar': return <>
      {['T2','T3','T4','T5','T6','T7','CN'].map((day,i) => <text key={day} x={43+i*39} y="73" textAnchor="middle">{day}</text>)}
      {Array.from({length:28},(_,i) =>
        <g key={i} transform={'translate('+(27+(i%7)*39)+' '+(85+Math.floor(i/7)*29)+')'}>
          <rect width="31" height="24" rx="5" fill={i===9 ? '#ffdb98' : i%7>4 ? '#e7ebf2' : '#bceedd'}/>
          <text x="15" y="17" textAnchor="middle">{i+1}</text>
        </g>)}
    </>;
    case 'payment': return <>
      <Rows rows={[[ 'Công tác phí','2.400.000 đ' ],['Trạng thái','Đã duyệt']]} />
      <path d="M55 162H265" stroke="#13a887" strokeWidth="3" />
      {['Lập phiếu','Trình duyệt','Phê duyệt'].map((label,i) => <g key={label} transform={'translate('+(55+i*105)+' 162)'}>
        <circle r="13" fill="#048968" /><path d="M-6 0l4 4 8-9" stroke="white" fill="none" strokeWidth="2.6"/>
        <text y="34" textAnchor="middle">{label}</text>
      </g>)}
    </>;
    case 'survey': return <>
      <rect x="19" y="55" width="282" height="114" rx="10" fill="#d2ebdc" />
      <path d="M20 96L87 111L146 56M86 111L102 169M183 55L272 168" stroke="white" strokeWidth="6" fill="none"/>
      <path d="M278 56C205 78 252 147 141 169" stroke="#6ecde5" strokeWidth="18" fill="none"/>
      <path d="M104 103L170 72L208 118L151 149Z" fill="#0cae9580" stroke="#00706c" strokeWidth="2"/>
      <path d="M155 119Q121 80 155 76Q189 80 155 119" fill="currentColor"/><circle cx="155" cy="93" r="6" fill="white"/>
      <text x="24" y="195">Lô A · Khảo sát</text><text x="296" y="195" textAnchor="end" fontWeight="600">3.200.000 đ</text>
    </>;
    case 'office': return <>
      <text x="160" y="74" textAnchor="middle" fontWeight="600">BIÊN BẢN HỌP</text>
      <path stroke="#cbd7e7" strokeWidth="5" strokeLinecap="round" d="M39 94H281M39 109H269M39 124H279M39 139H168"/>
      <rect x="165" y="151" width="120" height="45" rx="6" stroke="currentColor" strokeDasharray="4 3" fill="none"/>
      <path stroke="currentColor" strokeWidth="2" d="M181 183Q229 129 208 169T230 165Q216 188 261 168L191 188" fill="none"/>
    </>;
    case 'payslip': return <Rows rows={[[ 'Lương cơ bản','12.000.000 đ' ],['Phụ cấp','800.000 đ'],['Khấu trừ','− 500.000 đ'],['Thực nhận','12.300.000 đ']]} />;
    case 'stock': return <>
      {['Cáp điện','Bu lông','Ống thép'].map((label,i) => <g key={label} transform={'translate(24 '+(74+i*50)+')'}>
        <text>{label}</text><text x="271" textAnchor="end">{['240 m','150 chiếc','65 m'][i]}</text>
        <rect y="10" width="270" height="10" rx="5" fill="#e0eaf4"/>
        <rect y="10" width={[235,185,79][i]} height="10" rx="5" fill={i===2 ? '#ffad42':'currentColor'}/>
      </g>)}
    </>;
    case 'crm': return <>
      {['Tiềm năng · 24','Báo giá · 16','Đã chốt · 8'].map((label,i) =>
        <g key={label} transform={'translate(160 '+(56+50*i)+')'}>
          <rect x={-136+i*29} width={272-i*58} height="42" rx="10" fill="currentColor" />
          <text className="ovf-erp-inverse" y="26" textAnchor="middle">{label}</text>
        </g>)}
    </>;
    case 'purchase': return <Rows rows={[[ 'Vật tư','Đơn giá' ],['20 × Tấm thép','420.000 đ'],['10 × Ống thép','150.000 đ'],['Tổng tiền','9.900.000 đ']]} />;
    case 'sales': return <>
      <rect x="24" y="58" width="272" height="60" rx="10" fill="currentColor" />
      <text x="39" y="82" className="ovf-erp-inverse">Gói khảo sát</text>
      <text x="39" y="105" className="ovf-erp-inverse" fontSize="19" fontWeight="650">18.000.000 đ</text>
      <g transform="translate(0 69)"><Rows rows={[[ 'Số lượng','3 dự án' ],['Đơn giá','6.000.000 đ']]} /></g>
    </>;
    case 'production': return <>
      <circle cx="90" cy="128" r="51" fill="none" stroke="#dde8f3" strokeWidth="15"/>
      <circle cx="90" cy="128" r="51" fill="none" stroke="currentColor" strokeWidth="15" pathLength="100"
        strokeDasharray="75 25" transform="rotate(-90 90 128)" strokeLinecap="round"/>
      <text x="90" y="135" fontSize="21" fontWeight="600" textAnchor="middle">75%</text>
      <text x="170" y="107">Hoàn thành</text><text x="170" y="135" fontSize="18" fontWeight="600">150 / 200</text>
      <text x="170" y="159">sản phẩm</text>
    </>;
    case 'asset': return <>
      <text x="24" y="76">Máy toàn đạc</text><text x="296" y="76" textAnchor="end">Triệu đồng</text>
      <path d="M35 103L118 126L201 149L284 172V177H35Z" fill="currentColor" opacity=".15" />
      <path d="M35 103L118 126L201 149L284 172" fill="none" stroke="currentColor" strokeWidth="3"/>
      {[90,70,50,30].map((v,i) => <g key={i}>
        <circle cx={35+i*83} cy={103+i*23} r="5" fill="currentColor"/>
        <text x={35+i*83} y={93+i*23} textAnchor="middle">{v}</text>
        <text x={35+i*83} y="197" textAnchor="middle">N{i+1}</text>
      </g>)}
    </>;
  }
}

export const ErpIllustration = memo(function ErpIllustration({kind}: {kind: ErpKind}) {
  return <div className="ovf-erp-scene" data-kind={kind} aria-hidden="true">
    <svg viewBox="0 0 320 220" className="ovf-erp-sheet">
      <rect width="320" height="220" rx="15" fill="#fcfdff"/>
      <rect x="20" y="17" width="6" height="16" rx="3" fill="currentColor"/>
      <text x="35" y="30" fontSize="15" fontWeight="650">{titles[kind]}</text>
      <text x="296" y="29" fontSize="11" textAnchor="end">Minh họa</text>
      <path d="M0 45H320" stroke="#dde5ef"/>
      <Chart kind={kind}/>
    </svg>
  </div>;
});
