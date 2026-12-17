import { useState } from 'react';
import type { Params } from './project';
import { gcpCrs, parseMarks, type Marker, type Reference } from './survey';

export function Survey({
  params,
  change,
  index,
  setIndex,
  photo,
  notice,
}: {
  params: Params;
  change: (p: Params) => void;
  index: number;
  setIndex: (n: number) => void;
  photo: number;
  notice: (s: string) => void;
}) {
  const { ref, marks } = params;
  const m = marks[index];
  const [pasting, setPasting] = useState(false);
  const axes =
    gcpCrs(ref.epsg) === 'geographic'
      ? ['Kinh độ (°)', 'Vĩ độ (°)', 'Cao (m)']
      : ['Đông (m)', 'Bắc (m)', 'Cao (m)'];
  const update = (values: Partial<Marker>) =>
    change({ ...params, marks: marks.map((item, i) => (i === index ? { ...item, ...values } : item)) });
  return (
    <div className="fly-form">
      <h3>Định vị mô hình</h3>
      <label>
        Nguồn tọa độ
        <select
          value={ref.mode}
          onChange={(e) => change({ ...params, ref: { ...ref, mode: e.target.value as Reference['mode'] } })}
        >
          <option value="relative">Tương đối · không có tỷ lệ</option>
          <option value="gps">GPS ảnh · sơ bộ</option>
          <option value="gcp">GCP và điểm kiểm</option>
        </select>
      </label>
      {ref.mode === 'relative' ? (
        <p>Ảnh không có GPS vẫn dùng được để căn camera và dựng đám mây.</p>
      ) : ref.mode === 'gps' ? (
        <p>Cần ít nhất 3 tâm ảnh có GPS và độ cao, không thẳng hàng. Độ cao EXIF chưa được kiểm chứng.</p>
      ) : (
        <>
          <label>
            Hệ tọa độ mốc · EPSG
            <input
              type="number"
              value={ref.epsg}
              aria-invalid={!gcpCrs(ref.epsg)}
              onChange={(e) => change({ ...params, ref: { ...ref, epsg: +e.target.value } })}
            />
          </label>
          <p>
            WGS84/UTM (326xx, 327xx) dùng được ở mọi nơi. WGS84 4326, VN-2000 4756 và các múi VN-2000 (3405, 3406,
            5896–5899, 9205–9218) chỉ dùng cho bước “Tối ưu camera” trên Flycam desktop.
          </p>
          <label>
            Loại độ cao
            <select
              value={ref.heightKind ?? ''}
              onChange={(e) =>
                change({
                  ...params,
                  ref: { ...ref, heightKind: (e.target.value || undefined) as Reference['heightKind'] },
                })
              }
            >
              <option value="">Chưa khai báo</option>
              <option value="orthometric">Độ cao chuẩn (thủy chuẩn)</option>
              <option value="ellipsoidal">Độ cao elipxoit</option>
            </select>
          </label>
          <label>
            Hệ cao (m)
            <input
              value={ref.height}
              placeholder="Nhập hệ cao khảo sát"
              onChange={(e) => change({ ...params, ref: { ...ref, height: e.target.value } })}
            />
          </label>
          <h3>Mốc đo · {marks.length}</h3>
          <p>
            Cần 3 mốc khống chế không thẳng hàng và 1 điểm kiểm độc lập. Chọn mốc rồi bấm vị trí trên ít nhất
            2 ảnh.
          </p>
          <div className="fly-actions">
            <button
              onClick={() => {
                let n = marks.length + 1;
                while (marks.some((m) => m.id === 'M' + n)) n++;
                change({
                  ...params,
                  marks: [...marks, { id: 'M' + n, role: 'control', xyz: [0, 0, 0], observations: [] }],
                });
                setIndex(marks.length);
              }}
            >
              + Thêm mốc
            </button>
            <button onClick={() => setPasting(!pasting)}>Nhập CSV</button>
          </div>
          {pasting && (
            <label>
              Bảng id,role,x,y,z[,σ] hoặc có dòng tiêu đề (E,N,H; lon,lat,h) · phân cách , ; hoặc tab
              <input
                type="file"
                accept=".csv,.txt"
                onChange={async (e) => {
                  const file = e.currentTarget.files?.[0];
                  if (!file) return;
                  try {
                    const next = parseMarks(await file.text(), ref.epsg);
                    if (marks.length && !confirm('Thay toàn bộ mốc và dấu đo hiện tại?')) return;
                    change({ ...params, marks: next });
                    setIndex(0);
                    setPasting(false);
                  } catch (error) {
                    notice(String(error));
                  }
                }}
              />
            </label>
          )}
          {m && (
            <>
              <label>
                Mốc đang đo
                <select value={index} onChange={(e) => setIndex(+e.target.value)}>
                  {marks.map((a, i) => (
                    <option key={i} value={i}>
                      {a.id} · {a.role === 'check' ? 'Kiểm' : 'Khống chế'} · {a.observations.length} ảnh
                    </option>
                  ))}
                </select>
              </label>
              <div className="fly-grid">
                <label>
                  Mã mốc
                  <input value={m.id} onChange={(e) => update({ id: e.target.value })} />
                </label>
                <label>
                  Vai trò
                  <select value={m.role} onChange={(e) => update({ role: e.target.value as Marker['role'] })}>
                    <option value="control">Khống chế</option>
                    <option value="check">Kiểm tra</option>
                  </select>
                </label>
              </div>
              {axes.map((label, k) => (
                <label key={label}>
                  {label}
                  <input
                    type="number"
                    step="any"
                    value={m.xyz[k]}
                    onChange={(e) => {
                      const xyz: Marker['xyz'] = [...m.xyz];
                      xyz[k] = +e.target.value;
                      update({ xyz });
                    }}
                  />
                </label>
              ))}
              <div className="fly-actions">
                <button
                  disabled={!m.observations.some(([i]) => i === photo)}
                  onClick={() => update({ observations: m.observations.filter(([i]) => i !== photo) })}
                >
                  Bỏ dấu ảnh này
                </button>
                <button
                  onClick={() => {
                    if (confirm('Xóa mốc ' + m.id + ' và mọi dấu đo?')) {
                      change({ ...params, marks: marks.filter((a) => a !== m) });
                      setIndex(0);
                    }
                  }}
                >
                  Xóa mốc
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
