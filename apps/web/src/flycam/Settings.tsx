import { Button } from '@arco-design/web-react';
import type { Run } from './results';
import { original, type Quality } from './quality';
import notices from './wasm-notices.txt?url';
import { native, type Hardware } from './desktop';
import { useEffect, useState } from 'react';
import type { Params, Profile } from './project';
import { presets } from './project';
const modes = { low: 'Tiết kiệm', balanced: 'Cân bằng', high: 'Chất lượng cao', custom: 'Tùy chỉnh' };
const outputs = {
  cloud: 'Đám mây màu PLY',
  ortho: 'Ảnh trực giao',
  dsm: 'Mô hình bề mặt DSM',
  dtm: 'Địa hình ước tính DTM',
  mesh: 'Lưới OBJ phủ ảnh',
};
function HardwareHint({ mode = 'auto' }: { mode: Profile['accelerator'] }) {
  const [hw, setHW] = useState<Hardware>();
  useEffect(() => {
    if (mode !== 'cpu')
      native
        ?.hardware()
        .then(setHW)
        .catch(() => setHW({}));
  }, [mode]);
  if (!native)
    return (
      <small>
        {mode === 'cpu'
          ? 'Ghép bằng CPU. Dựng dày dùng SIMD đa luồng khi hỗ trợ.'
          : 'Tự chọn WebGPU để ghép điểm và dựng dày. Khi không dùng được GPU, chuyển sang CPU.'}{' '}
        Ảnh ở lại trên máy.
      </small>
    );
  if (mode === 'cpu') return <small>Tìm và ghép điểm bằng CPU.</small>;

  if (!hw) return <small>Đang kiểm tra GPU…</small>;
  const cuda = mode !== 'opencl' && hw.cuda;
  const device = cuda || (mode !== 'cuda' && hw.opencl);
  if (!device) return <small>Chưa thấy GPU tương thích. Ứng dụng sẽ dùng CPU.</small>;
  return (
    <small>
      {device} ·{' '}
      {cuda && mode !== 'hybrid'
        ? 'Tìm và ghép điểm bằng CUDA.'
        : 'CPU tìm điểm, ' + (cuda ? 'CUDA' : 'OpenCL') + ' ghép điểm.'}{' '}
      DEM và Ortho dùng CPU.
    </small>
  );
}
const labels = {
  dense: 'Chất lượng điểm dày',
  dem: 'Độ phân giải DEM',
  ortho: 'Độ phân giải Ortho',
};
type Stage = keyof Quality;

function QualitySelect({
  field,
  quality,
  change,
  spacing,
}: {
  field: Stage;
  quality: Quality;
  change: (q: Quality) => void;
  spacing?: number;
}) {
  const options: [number, string][] =
    field === 'dense'
      ? [
          [640, 'Nhanh · 640 px'],
          [1800, 'Cân bằng · 1.800 px'],
          [3200, 'Cao · 3.200 px'],
        ]
      : [
          [1, 'Cao'],
          [2, 'Cân bằng'],
          [4, 'Nhanh'],
        ];
  return (
    <label className="fly-quality">
      {labels[field]}
      <select
        aria-label={labels[field]}
        value={quality[field]}
        onChange={(e) => change({ ...quality, [field]: Number(e.target.value) })}
      >
        {field === 'ortho' && <option value={0}>Theo ảnh gốc · tối đa 3.200 px</option>}
        {field === 'dense' && !quality.dense && <option value={0}>Theo ảnh đã căn (bản cũ)</option>}
        {options.map(([value, title]) => (
          <option key={value} value={value}>
            {title}
            {field !== 'dense' &&
              ' · ' +
                (spacing
                  ? (spacing * value * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' cm/px'
                  : 'ô ' + value + '×')}
          </option>
        ))}
      </select>
    </label>
  );
}

export function WebStageBar({
  stage,
  editing,
  run,
  quality,
  available,
  busy,
  onRun,
  visit,
  settings,
}: {
  stage: number;
  editing: boolean;
  run: Run;
  quality: Quality;
  available: boolean;
  busy: boolean;
  onRun: (phase: Stage, q: Quality) => void;
  visit: (step: number) => void;
  settings: () => void;
}) {
  const [choice, choose] = useState(quality);
  const r = run.report;
  const next = editing ? stage : stage + 1;
  const field: Stage | undefined =
    !available || r.status !== 'complete'
      ? undefined
      : next === 3
        ? 'dense'
        : !r.fit.epsg
          ? undefined
          : next === 4
            ? 'dem'
            : next === 5
              ? 'ortho'
              : undefined;
  const title =
    r.status === 'rejected'
      ? 'Kiểm tra lại mốc đo'
      : stage === 6
        ? 'Xuất sản phẩm'
        : stage === 5 && r.files['ortho.png']
          ? 'Bình đồ trực giao'
          : stage >= 4 && r.grid
            ? 'Mô hình độ cao'
            : stage >= 3 && r.dense
              ? r.dense.toLocaleString('vi-VN') + ' điểm dày'
              : 'Đã căn ' + r.registered + ' ảnh';
  const actions = { dense: 'Dựng điểm dày', dem: 'Tạo DEM', ortho: 'Tạo Ortho' };
  const info = {
    dense: 'Dùng ảnh gốc và vị trí máy ảnh đã căn.',
    dem: 'Dùng lại điểm dày để tạo DSM và DTM ước tính.',
    ortho: 'Chiếu ảnh lên DEM đã tạo. Có thể chọn kích thước ô riêng.',
  };
  const spacing = r.grid ? r.grid.gsd / (r.config.quality?.dem ?? 1) : r.denseGsd;
  return (
    <div className="fly-checkbar fly-quality-bar">
      <div>
        <strong>{title}</strong>
        <div>
          {r.status === 'rejected'
            ? 'Sai số mốc vượt ngưỡng. Kiểm tra dấu đo trước khi chạy lại.'
            : field
              ? info[field]
              : !r.fit.epsg
                ? 'Cần GPS hoặc mốc đo để tạo DEM và Ortho.'
                : stage === 6
                  ? 'Tải từng tệp bên phải hoặc chọn WebP và S3 để xuất bản.'
                  : 'Kiểm tra độ phủ trước khi xuất.'}
        </div>
      </div>
      <Button disabled={busy} onClick={settings}>
        Thiết lập
      </Button>
      {field ? (
        <>
          <fieldset disabled={busy}>
            <QualitySelect field={field} quality={choice} change={choose} spacing={spacing} />
          </fieldset>
          <Button type="primary" disabled={busy} onClick={() => onRun(field, choice)}>
            {actions[field]}
          </Button>
        </>
      ) : (
        stage !== 6 && (
          <Button type="primary" disabled={busy} onClick={() => visit(6)}>
            Xuất sản phẩm
          </Button>
        )
      )}
    </div>
  );
}

export function Settings({
  params,
  qualityChange,
  change,
  gps,
}: {
  gps: boolean;
  qualityChange: (quality: Quality) => void;
  params: Params;
  change: (v: Params) => void;
}) {
  const { profile: p, ref } = params;
  const [advanced, show] = useState(p.mode === 'custom');
  const update = (patch: Partial<Profile>) => change({ ...params, profile: { ...p, ...patch } });
  const modeButtons = (
    <div className="fly-modes">
      {Object.entries(modes).map(([key, title]) => (
        <button
          key={key}
          aria-pressed={p.mode === key}
          onClick={() => {
            const mode = key as Profile['mode'];
            if (mode === 'custom') {
              show(true);
              return update({ mode });
            }
            const [side, threads, ram, tile] = presets[mode];
            update({ mode, side, threads, ram, tile });
          }}
        >
          {title}
        </button>
      ))}
    </div>
  );
  return (
    <div className="fly-form">
      <h3>{native ? 'Căn ảnh' : '2 · Chất lượng căn ảnh'}</h3>
      {!native && (
        <>
          {modeButtons}
          <small>
            Cạnh dài tối đa {Math.min(3200, p.side).toLocaleString('vi-VN')} px · {p.threads} luồng · {p.ram}{' '}
            GiB
          </small>
          <small>Ảnh thu nhỏ chỉ dùng để căn. Dựng điểm dày và tạo Ortho đọc lại ảnh gốc.</small>
          <h3>3–5 · Thiết lập từng bước</h3>
          {(['dense', 'dem', 'ortho'] as const).map((field) => (
            <QualitySelect key={field} field={field} quality={p.quality ?? original} change={qualityChange} />
          ))}
          <small>
            Cạnh ảnh dựng dày giới hạn theo ảnh gốc. Ô 1× theo lưới điểm dày. Ô 2× và 4× cho tệp nhỏ hơn.
          </small>
          <h3>Chạy tự động</h3>
        </>
      )}
      <label>
        Sản phẩm khi chạy tự động
        <select
          value={p.stage === 'align' ? 'align' : ref.mode}
          onChange={(e) => {
            const target = e.target.value;
            if (target === 'align') return update({ stage: 'align' });
            const mode = target as Params['ref']['mode'];
            change({
              ...params,
              ref: { ...ref, mode },
              profile: { ...p, stage: 'full', outputs: ['cloud', 'ortho', 'dsm', 'dtm', 'mesh'] },
            });
          }}
        >
          <option value="relative">Đám mây 3D</option>
          <option value="gps" disabled={!gps}>
            3D, DEM và Ortho theo GPS
          </option>
          {ref.mode === 'gcp' && <option value="gcp">3D, DEM và Ortho theo mốc</option>}
          <option value="align">Chỉ căn ảnh</option>
        </select>
      </label>
      <p>
        {p.stage === 'align'
          ? 'Xem nhanh vị trí máy ảnh và các điểm liên kết.'
          : ref.mode === 'relative'
            ? gps
              ? 'Chọn bản đồ GPS nếu bạn cần bình đồ và địa hình.'
              : 'Chạy tự động để dựng điểm dày không cần GPS. Để tạo bản đồ, cần ba vị trí GPS có độ cao không thẳng hàng hoặc thêm mốc đo.'
            : ref.mode === 'gps'
              ? 'Định vị sơ bộ theo GPS ảnh. Kiểm tra mốc trước khi dùng để đo đạc.'
              : 'Dùng các mốc đã đánh dấu trên ảnh.'}
      </p>
      <h3>Hiệu năng</h3>
      <label>
        Bộ xử lý
        <select
          aria-label="Bộ xử lý"
          value={!native && p.accelerator !== 'cpu' ? 'auto' : (p.accelerator ?? 'auto')}
          onChange={(e) => update({ accelerator: e.target.value as Profile['accelerator'] })}
        >
          <option value="auto">Tự động</option>
          <option value="cpu">Chỉ CPU</option>
          {native && (
            <>
              <option value="cuda">NVIDIA CUDA</option>
              <option value="opencl">GPU phổ thông (OpenCL)</option>
              <option value="hybrid">CPU + GPU</option>
            </>
          )}
        </select>
      </label>
      <HardwareHint mode={p.accelerator} />
      {!native && (
        <small>
          Web · Dựng điểm dày, DEM, Ortho và xuất WebP lên S3.{' '}
          <a href={notices} download="Giay-phep.txt">
            Giấy phép
          </a>
        </small>
      )}
      {native && modeButtons}
      <button aria-label="Nâng cao" aria-expanded={advanced} onClick={() => show(!advanced)}>
        Nâng cao
      </button>
      {advanced && (
        <>
          <div className="fly-grid">
            {(
              [
                ['side', 'Cạnh ảnh (px)'],
                ['threads', 'Luồng CPU'],
                ['ram', 'RAM dự kiến (GiB)'],
                ['tile', 'Cạnh ô xử lý (px)'],
              ] as const
            ).map(([id, label]) => (
              <label key={id}>
                {label}
                <input
                  type="number"
                  min={1}
                  value={p[id]}
                  disabled={p.mode !== 'custom'}
                  onChange={(e) => update({ [id]: +e.target.value })}
                />
              </label>
            ))}
          </div>
          <small>
            {native
              ? 'Ứng dụng điều chỉnh theo tài nguyên còn trống. Báo cáo ghi cấu hình đã chạy.'
              : 'Tiêu cự cố định dành cho ảnh chụp song song. Cạnh ảnh xử lý tối đa 3200 px. Thông số ô điều chỉnh dải khớp chiều sâu.'}
          </small>
          <h3>Căn ảnh</h3>
          <div className="fly-grid">
            <label>
              Ghép cặp
              <select value={p.pairs} onChange={(e) => update({ pairs: e.target.value as Profile['pairs'] })}>
                <option value="sequence">Theo tuyến bay</option>
                <option value="all">Tất cả cặp ảnh</option>
              </select>
            </label>
            <label>
              Tiêu cự (px, 0 để tự tính)
              <input
                type="number"
                min="0"
                value={ref.focal}
                onChange={(e) => change({ ...params, ref: { ...ref, focal: +e.target.value } })}
              />
            </label>
            <label>
              Quy trình
              <select value={p.stage} onChange={(e) => update({ stage: e.target.value as Profile['stage'] })}>
                <option value="align">Chỉ căn ảnh</option>
                <option value="full">Căn và dựng sản phẩm</option>
              </select>
            </label>
          </div>
          {native && p.stage === 'full' && (
            <>
              <h3>Sản phẩm</h3>
              {ref.mode === 'relative' && (
                <p>Chọn GPS hoặc GCP trong mục Mốc đo để xuất bình đồ và địa hình theo mét.</p>
              )}
              {Object.entries(outputs).map(([key, name]) => {
                const available = key === 'cloud' || ref.mode !== 'relative';
                return (
                  <label className="fly-check" key={key}>
                    <input
                      type="checkbox"
                      disabled={!available}
                      checked={available && p.outputs.includes(key)}
                      onChange={(e) =>
                        update({
                          outputs: e.target.checked
                            ? [...p.outputs, key]
                            : p.outputs.filter((x) => x !== key),
                        })
                      }
                    />
                    {name}
                  </label>
                );
              })}
            </>
          )}
        </>
      )}
    </div>
  );
}
