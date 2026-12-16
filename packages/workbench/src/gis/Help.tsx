import {createPortal} from 'react-dom';
import {useEffect,useRef,useState} from 'react';
import {useAppearance} from '../components/Appearance';
import {useGis} from './projectModel';
import {projectLink} from './projectLink';
import './help.css';

export function Help({close}:{close:()=>void}){
  const m=useGis(),appearance=useAppearance();
  const dialog=useRef<HTMLDialogElement>(null);
  const [status,report]=useState('');
  useEffect(()=>{dialog.current?.showModal()},[]);
  const link=m.scope.projectId?location.origin+projectLink(m.scope):'';
  const diagnostic=JSON.stringify({
    app:'OpenViệt GIS',desktop:true,online:m.connected,
    mode:matchMedia('(display-mode: standalone)').matches?'PWA':'web',
    viewport:[innerWidth,innerHeight],pixelRatio:devicePixelRatio,
    projectOpen:!!m.scope.projectId,mapError:!!m.failure,imageryError:!!m.tileError,
    loading:m.loading,layers:m.layers.filter(r=>r.meta.readable).length,
    errors:m.layers.filter(r=>r.meta.readable&&r.error).length,
    pendingWrite:!!m.delta.batch||!!m.doc.pending,
  },null,2);
  async function copy(text:string,message:string){
    try{await navigator.clipboard.writeText(text);report(message)}
    catch{report('Chưa được quyền sao chép. Chọn nội dung và nhấn Ctrl+C.')}
  }
  return createPortal(<dialog ref={dialog} className="ovg-create ovg-guide" aria-label="Hướng dẫn GIS" onClose={close}>
    <header><strong>OpenViệt GIS</strong><button onClick={close}>Đóng</button></header>
    <section>
      <h2>Thao tác bản đồ</h2>
      <dl>
        <dt>Di chuyển</dt><dd>Giữ Space rồi kéo. Cuộn để thu phóng. Giữ chuột phải và kéo để xoay hoặc nghiêng.</dd>
        <dt>Lớp dữ liệu</dt><dd>Nhấp đúp tên lớp để mở thuộc tính. Nhấp phải để xuất dữ liệu. Chọn đối tượng để xem thuộc tính và trao đổi.</dd>
        <dt>Số hóa</dt><dd>Nhấp để thêm đỉnh. Nhấp phải để kết thúc. Mở Số hóa nâng cao để nhập tọa độ, khoảng cách và phương vị.</dd>
        <dt>Khóa khi vẽ</dt><dd>Trên bản đồ, nhấn X, Y, D hoặc A để nhập tọa độ, độ dài hoặc góc. Giữ Ctrl và nhấn phím đó để khóa hoặc nhả giá trị tại con trỏ. Shift+X và Shift+Y đổi từng trục sang độ lệch mét chiếu. Shift+A đổi góc theo cạnh trước.</dd>
        <dt>Làm lại đỉnh</dt><dd>Ctrl+Shift+Z để làm lại. Khi còn đỉnh vừa hoàn tác, Ctrl+Y cũng làm lại và nút khóa Y vẫn dùng được.</dd>
        <dt>Tìm nhanh</dt><dd>Nhấn Ctrl+K để tìm lớp, đối tượng hoặc lệnh. Gõ GPS để mở khung khảo sát và dẫn đường.</dd>
        <dt>Bố cục</dt><dd>Kéo tab để sắp xếp khung. Vào Thiết lập để đổi phím tắt hoặc khôi phục bố cục.</dd>
      </dl>
      {link&&<details><summary>Liên kết dự án</summary>
        <p>Chỉ thành viên đã được cấp quyền mới mở được dự án này.</p>
        <input readOnly aria-label="Địa chỉ dự án" value={link} onFocus={e=>e.target.select()}/>
        <button onClick={()=>copy(link,'Đã sao chép liên kết.')}>Sao chép liên kết</button>
      </details>}
      <details><summary>Giới thiệu và cài đặt</summary>
        <p>Ứng dụng bản đồ trong OpenViệt Framework, sử dụng MapLibre và PostgreSQL/PostGIS. Cần kết nối máy chủ để lưu dự án.</p>
        {appearance?.installButton??<p>{matchMedia('(display-mode: standalone)').matches?'Đang chạy dưới dạng ứng dụng.':'Mở menu trình duyệt để cài đặt.'}</p>}
      </details>
      <details><summary>Chẩn đoán</summary><pre>{diagnostic}</pre>
        <button onClick={()=>copy(diagnostic,'Đã sao chép thông tin chẩn đoán.')}>Sao chép chẩn đoán</button>
      </details>
      {status&&<p role="status">{status}</p>}
    </section>
  </dialog>,document.body);
}
