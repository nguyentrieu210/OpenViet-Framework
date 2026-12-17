import type { ReactNode } from 'react';
import { photoName, photoStatus, type Photo } from './photos';
import type { Params } from './project';
import type { Run } from './results';

const n = (v: number | undefined, digits: number) =>
  v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

// Reference pane: cameras and markers with their source coordinates and fit errors.
export function Reference({
  photos,
  params,
  change,
  run,
  selected,
  select,
  mark,
  chooseMark,
  aligned,
  children,
}: {
  photos: Photo[];
  params: Params;
  change: (p: Params) => void;
  run?: Run;
  selected: number;
  select: (i: number) => void;
  mark: number;
  chooseMark: (i: number) => void;
  aligned?: (i: number) => boolean;
  children: ReactNode;
}) {
  const fit = run?.report.fit;
  const residual = (id: string) => fit?.residuals?.find((r) => r.id === id)?.distance_m;
  const gps = photos.filter((p) => p.position).length;
  const done = aligned ? photos.filter((_, i) => aligned(i)).length : 0;
  return (
    <div className="fly-reference">
      <section aria-labelledby="fly-ref-cameras">
        <h3 id="fly-ref-cameras">Ảnh chụp</h3>
        <div className="fly-table">
          <table aria-labelledby="fly-ref-cameras">
            <thead>
              <tr>
                <th scope="col">Ảnh</th>
                <th scope="col">Kinh độ</th>
                <th scope="col">Vĩ độ</th>
                <th scope="col">Cao (m)</th>
                <th scope="col">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {photos.map((p, i) => (
                <tr key={i} data-selected={i === selected} onClick={() => select(i)}>
                  <th scope="row">
                    <button type="button" onClick={() => select(i)}>
                      {photoName(p)}
                    </button>
                  </th>
                  <td>{n(p.position?.longitude, 6)}</td>
                  <td>{n(p.position?.latitude, 6)}</td>
                  <td>{n(p.position?.altitude ?? undefined, 1)}</td>
                  <td>
                    {photoStatus(p)}
                    {aligned && (aligned(i) ? ' · Đã căn' : ' · Chưa căn')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="fly-total">
          {photos.length} ảnh · {gps} có GPS{aligned ? ' · ' + done + ' đã căn' : ''}
        </p>
      </section>
      <section aria-labelledby="fly-ref-marks">
        <h3 id="fly-ref-marks">Mốc đo</h3>
        {params.marks.length ? (
          <div className="fly-table">
            <table aria-labelledby="fly-ref-marks">
              <thead>
                <tr>
                  <th scope="col" title="Bỏ chọn để dùng làm điểm kiểm">
                    Khống chế
                  </th>
                  <th scope="col">Mốc</th>
                  <th scope="col">Đông (m)</th>
                  <th scope="col">Bắc (m)</th>
                  <th scope="col">Cao (m)</th>
                  <th scope="col">Ảnh</th>
                  <th scope="col">Sai số (m)</th>
                </tr>
              </thead>
              <tbody>
                {params.marks.map((m, i) => (
                  <tr key={i} data-selected={i === mark} onClick={() => chooseMark(i)}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={'Dùng ' + m.id + ' làm mốc khống chế'}
                        checked={m.role === 'control'}
                        // The row click arms mark placing; the role toggle must not.
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          change({
                            ...params,
                            marks: params.marks.map((x, k) =>
                              k === i ? { ...x, role: e.target.checked ? 'control' : 'check' } : x,
                            ),
                          })
                        }
                      />
                    </td>
                    <th scope="row">
                      <button type="button" onClick={() => chooseMark(i)}>
                        {m.id}
                      </button>
                    </th>
                    <td>{n(m.xyz[0], 3)}</td>
                    <td>{n(m.xyz[1], 3)}</td>
                    <td>{n(m.xyz[2], 3)}</td>
                    <td>{m.observations.length}</td>
                    <td>{n(residual(m.id), 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="fly-total">Chưa có mốc. Chọn GCP ở Nguồn tọa độ rồi thêm mốc.</p>
        )}
        {fit && (
          <p className="fly-total">
            {fit.xy != null ? 'RMSE ngang ' + n(fit.xy, 4) + ' m · đứng ' + n(fit.z ?? undefined, 4) + ' m' : 'Chưa có sai số mốc'}
            {!!fit.rejected?.length && ' · Mốc loại ' + fit.rejected.join(', ')}
          </p>
        )}
      </section>
      {children}
    </div>
  );
}
