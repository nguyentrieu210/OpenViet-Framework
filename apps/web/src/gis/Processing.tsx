import {useLayoutEffect, useRef, useState} from 'react';
import {Button} from '@arco-design/web-react';
import {IconClose} from '@arco-design/web-react/icon';
import type {LocalLayer} from './HostedGis';
import type {Operation, Request} from './vectorOps';
import './processing.css';

type Props = {
  initial?:Operation;
  layers:LocalLayer[];
  layer?:LocalLayer;
  close:()=>void;
  add:(name:string,geojson:unknown)=>void;
};

const tools: Record<Operation,[string,string]> = {
  buffer: ['Vùng đệm', 'Tạo vùng đệm quanh từng đối tượng và giữ thuộc tính gốc.'],
  intersect: ['Giao cắt', 'Hai lớp vùng. Mỗi cặp giao nhau tạo một đối tượng, thuộc tính lớp phủ có tiền tố overlay_.'],
  clip: ['Cắt theo vùng', 'Giữ phần vùng đầu vào nằm trong lớp phủ. Các vùng phủ chồng nhau chỉ cắt một lần.'],
  union: ['Hợp nhất vùng', 'Gộp mọi vùng trong một lớp, xóa ranh giới chung. Kết quả chỉ lưu số đối tượng nguồn.'],
  centroid: ['Tâm hình học', 'Tính tâm từng đối tượng trên mặt phẳng kinh vĩ độ, theo độ dài đường hoặc diện tích vùng. Tâm có thể nằm ngoài vùng lõm.'],
};

export default function Processing({initial,layers, layer, close, add}:Props) {
  const popup = useRef<HTMLDialogElement>(null);
  const cancel = useRef<() => void>(()=>{});
  const [operation, setOperation] = useState<Operation>(initial??'buffer');
  const [input, setInput] = useState(layer?.id ?? layers[0]?.id);
  const [other, setOther] = useState('');
  const [metres, setMetres] = useState('100');
  const [name, setName] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const source = layers.find(l => l.id === input);
  const pair = operation === 'intersect' || operation === 'clip';
  const available = layers.filter(l => l.id !== input);
  const overlay = pair ? available.find(l => l.id === other) ?? available[0] : undefined;
  const output = name ?? (tools[operation][0] + ' - ' + (source?.name ?? '').replace(/\.(geojson|json)$/i,'')).slice(0,100);
  const radius = Number(metres.trim().replace(',','.'));

  useLayoutEffect(() => {
    const dialog = popup.current!;
    dialog.showModal();
    return () => { cancel.current(); dialog.close(); };
  }, []);

  function dismiss() {
    cancel.current();
    close();
  }

  function run() {
    if (busy || !source || (pair && !overlay)) return;
    const title = output.trim().replace(/\.(geojson|json)$/i,'').trim();
    if (!title || /[\\/:*?"<>|]/.test(title)) return setError('Nhập tên lớp không chứa ký tự đường dẫn.');
    if (operation === 'buffer' && !(radius > 0 && radius <= 100000))
      return setError('Bán kính phải lớn hơn 0 và không vượt 100.000 m.');
    if (source.features.length+(overlay?.features.length ?? 0)>500 || source.vertices+(overlay?.vertices ?? 0)>20000)
      return setError('Mỗi lần xử lý tối đa 500 đối tượng và 20.000 đỉnh trên các lớp đã chọn.');
    setError('');
    setBusy(true);
    function fail(message:string) {
      cancel.current();
      setBusy(false);
      setError(message);
    }
    try {
      const worker = new Worker(new URL('./vectorOps.worker.ts', import.meta.url), {type:'module'});
      const timeout = window.setTimeout(() => fail('Đã dừng sau 15 giây. Hãy tách lớp nhỏ hơn.'), 15000);
      cancel.current = () => {
        window.clearTimeout(timeout);
        worker.onmessage = worker.onmessageerror = worker.onerror = null;
        worker.terminate();
      };
      worker.onerror = worker.onmessageerror = () => fail('Không chạy được bộ xử lý vector. Hãy tải lại ứng dụng.');
      worker.onmessage = ({data}) => {
        if (data.error) return fail(data.error);
        try {
          add(title, data.result);
          dismiss();
        } catch (err) {
          fail(err instanceof Error ? err.message : 'Không thể thêm lớp kết quả.');
        }
      };
      // Never serialize File handles, styles, or the layer's edit history.
      worker.postMessage({operation,source:source.features,overlay:overlay?.features,radius} satisfies Request);
    } catch {
      fail('Không thể mở bộ xử lý hoặc đọc thuộc tính của lớp.');
    }
  }

  function option(l:LocalLayer) {
    return <option key={l.id} value={l.id}>{l.name} · {l.features.length} đối tượng</option>;
  }

  return <dialog ref={popup} className="ov-gis-process" role="dialog" aria-label="Xử lý vector"
    onCancel={e=>{e.preventDefault();dismiss();}}>
    <form onSubmit={e=>{e.preventDefault();run();}} onChange={()=>setError('')}>
      <header><strong>Xử lý vector</strong>
        <Button type="text" htmlType="button" icon={<IconClose />} aria-label="Đóng" onClick={dismiss} />
      </header>
      <fieldset disabled={busy}>
        <label>Công cụ<select aria-label="Công cụ" value={operation}
          onChange={e=>setOperation(e.target.value as Operation)}>
          {Object.entries(tools).map(([id,[title]])=><option key={id} value={id}>{title}</option>)}
        </select></label>
        {operation==='buffer' && <label>Bán kính (m)<input inputMode="decimal" value={metres}
          onChange={e=>setMetres(e.target.value)} /></label>}
        <p>{tools[operation][1]}</p>
        <label className="gp-full">Lớp đầu vào<select aria-label="Lớp đầu vào" value={input ?? ''}
          onChange={e=>setInput(e.target.value)}>{layers.map(option)}</select></label>
        {pair && <label className="gp-full">Lớp phủ<select aria-label="Lớp phủ" value={overlay?.id ?? ''}
          disabled={!overlay} onChange={e=>setOther(e.target.value)}>{available.map(option)}</select></label>}
        <label className="gp-full">Tên lớp kết quả<input maxLength={100} value={output} onChange={e=>setName(e.target.value)} /></label>
        <p>Kết quả 2D · Tối đa 500 đối tượng và 20.000 đỉnh đầu vào.</p>
        {(!source || (pair && !overlay) || error) && <div role="alert">
          {!source ? 'Mở lớp dữ liệu trước khi xử lý.' : pair && !overlay ? 'Mở thêm một lớp vùng làm lớp phủ.' : error}
        </div>}
      </fieldset>
      <footer>
        {busy && <span role="status">Đang xử lý…</span>}
        <Button htmlType="button" onClick={dismiss}>{busy ? 'Dừng' : 'Hủy'}</Button>
        <Button type="primary" htmlType="submit" loading={busy} disabled={!source || (pair && !overlay)}>Tạo lớp</Button>
      </footer>
    </form>
  </dialog>;
}
