import { original, type Quality } from './quality';
import notices from './wasm-notices.txt?url';
import { native, type Hardware } from './desktop';
import { useEffect, useState } from 'react';
import type { Params, Profile } from './project';
import { machine, presets, webDefaults } from './project';
const modes = { low: 'Tiết kiệm', balanced: 'Cân bằng', high: 'Chất lượng cao', custom: 'Tùy chỉnh' };
const outputs = {
  cloud: 'Đám mây màu PLY',
  ortho: 'Ảnh trực giao',
  dsm: 'Mô hình bề mặt DSM',
  dtm: 'Địa hình ước tính DTM',
  mesh: 'Lưới OBJ phủ ảnh',
};
function HardwareHint({ mode = 'auto' }: { mode: Profile['accelerator'] }) {
  const [adapter, setAdapter] = useState('Đang kiểm tra WebGPU…');
  useEffect(() => {
    if (native || mode === 'cpu') return;
    let live = true;
    async function detect() {
      try {
        const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
        const info = (
          a as
            | { info?: { vendor?: string; architecture?: string; description?: string; isFallbackAdapter?: boolean } }
            | undefined
        )?.info;
        if (live)
          setAdapter(
            a
              ? [
                  info?.isFallbackAdapter ? 'WebGPU phần mềm' : 'WebGPU',
                  info?.vendor,
                  info?.architecture,
                  info?.description,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'Trình duyệt chưa cấp GPU',
          );
      } catch {
        if (live) setAdapter('Không kiểm tra được GPU');
      }
    }
    void detect();
    return () => {
      live = false;
    };
  }, [mode]);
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
        {mode !== 'cpu' && <strong>{adapter}. </strong>}Ảnh ở lại trên máy.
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
export type Stage = Exclude<keyof Quality, 'edits' | 'detailed' | 'precision'>;

export function QualitySelect({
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
          [8192, 'Gốc · tối đa 8.192 px'],
        ]
      : [
          [1, 'Cao'],
          [2, 'Cân bằng'],
          [4, 'Nhanh'],
        ];
  // SPEC 118 FR-1181: Ortho cells are the native photo cell ×1, ×2, ×4; the source-photo option (0)
  // of older projects reads as Cao.
  return (
    <label className="fly-quality">
      {labels[field]}
      <select
        aria-label={labels[field]}
        value={field === 'ortho' ? quality.ortho || 1 : quality[field]}
        onChange={(e) => change({ ...quality, [field]: Number(e.target.value) })}
      >
        {field === 'dense' && !quality.dense && <option value={0}>Theo ảnh đã căn (bản cũ)</option>}
        {options.map(([value, title]) => (
          <option key={value} value={value}>
            {title}
            {field !== 'dense' &&
              ' · ' +
                (spacing
                  ? (spacing * value * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' cm/px'
                  : field === 'ortho'
                    ? 'ô gốc ×' + value
                    : 'ô ' + value + '×')}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Settings({
  params,
  qualityChange,
  afterChange,
  change,
  gps,
}: {
  gps: boolean;
  qualityChange: (quality: Quality) => void;
  afterChange: (after: Profile['after']) => void;
  params: Params;
  change: (v: Params) => void;
}) {
  const { profile: p, ref } = params;
  const resources = machine(p);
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
              return update(native ? { mode } : { mode, ...resources });
            }
            const [side, threads, ram, tile] = presets[mode];
            update({ mode, side, tile, ...(native ? { threads, ram } : machine({ ...p, mode })) });
          }}
        >
          {title}
        </button>
      ))}
    </div>
  );
  return (
    <div className="fly-form">
      <h3>{native ? 'Căn ảnh' : 'Chất lượng căn ảnh'}</h3>
      {!native && (
        <>
          <div className="fly-station">
            <strong>
              {p.mode === 'custom' ? 'Tùy chỉnh' : webDefaults().workstation ? 'Workstation · tự động' : 'Tự động'} ·{' '}
              {navigator.hardwareConcurrency || '—'} CPU logic
            </strong>
            <small>
              Ngân sách tối đa {resources.threads} luồng · {resources.ram} GiB. Mỗi bước tự giảm theo kích thước ảnh.
              Trình duyệt có thể ẩn RAM thật. {globalThis.crossOriginIsolated ? 'Có bộ nhớ dùng chung.' : <a href="/app?app=openviet_flycam" target="_blank" rel="noopener">Mở tab Flycam hỗ trợ Rayon</a>}
            </small>
            <button type="button" onClick={() => update({ ...webDefaults(), accelerator: 'auto' })}>
              Tự nhận lại cấu hình
            </button>
          </div>
          {modeButtons}
          <small>
            Cạnh dài tối đa {Math.min(3200, p.side).toLocaleString('vi-VN')} px · {resources.threads} luồng ·{' '}
            {resources.ram} GiB
          </small>
          <button
            type="button"
            onClick={() => {
              const { quality: _, ...alignment } = webDefaults();
              update(alignment);
            }}
          >
            Căn ảnh theo máy
          </button>
          <small>Ảnh thu nhỏ chỉ dùng để căn. Dựng điểm dày và tạo Ortho đọc lại ảnh gốc.</small>
          <h3>Thiết lập từng bước</h3>
          <div className="fly-resolutions">
            {(['dense', 'dem', 'ortho'] as const).map((field) => (
              <QualitySelect key={field} field={field} quality={p.quality ?? original} change={qualityChange} />
            ))}
          </div>
          <small>
            Cạnh ảnh dựng dày giới hạn theo ảnh gốc. DEM ô 1× theo lưới điểm dày. Ortho lấy màu từ ảnh gốc, ô gốc ×1
            bằng một điểm ảnh gốc trên mặt đất. Ô 2× và 4× cho tệp nhỏ hơn.
          </small>
          <label className="fly-check">
            <input
              type="checkbox"
              checked={!!p.quality?.detailed}
              onChange={(e) => qualityChange({ ...(p.quality ?? original), detailed: e.target.checked })}
            />
            Ghép ưu tiên chi tiết (thử nghiệm)
          </label>
          <label className="fly-check">
            <input
              type="checkbox"
              checked={!p.quality?.detailed && p.quality?.precision !== false}
              disabled={!!p.quality?.detailed}
              onChange={(e) => qualityChange({ ...(p.quality ?? original), precision: e.target.checked })}
            />
            Tối ưu đường nối 2D và cân màu
          </label>
          <small>Graph Cut và ghép hai dải tần có thể làm đường nối rõ hơn. Tắt để giữ chuyển màu mềm.</small>
          <h3>Chạy tự động</h3>
        </>
      )}
      <label>
        Sản phẩm khi chạy tự động
        <select
          value={p.stage === 'align' ? 'align' : ref.mode==='gps' && !native && (p.websfm ?? location.pathname.startsWith('/app')) ? 'websfm' : ref.mode}
          onChange={(e) => {
            const target = e.target.value;
            if (target === 'align') return update({ stage: 'align' });
            const mode = (target==='websfm'?'gps':target) as Params['ref']['mode'];
            change({
              ...params,
              ref: { ...ref, mode },
              profile: { ...p, websfm:target==='websfm', stage: 'full', outputs: ['cloud', 'ortho', 'dsm', 'dtm', 'mesh'] },
            });
          }}
        >
          <option value="relative">Đám mây 3D</option>
          {!native && <option value="websfm" disabled={!gps}>WebSfM · 3D, DSM và Ortho theo GPS</option>}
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
      <label>
        Sau khi thêm ảnh
        <select value={p.after ?? ''} onChange={(e) => afterChange((e.target.value || undefined) as Profile['after'])}>
          <option value="">Không làm gì</option>
          <option value="align">Căn ảnh</option>
          <option value="auto">Chạy tự động</option>
        </select>
      </label>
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
          {!native && (
            <details>
              <summary>Hiệu chỉnh camera và ràng buộc tọa độ</summary>
              <label className="fly-check">
                <input
                  type="checkbox"
                  checked={!!p.selfCalibrate}
                  disabled={!!p.lens || !!ref.focal}
                  onChange={(e) => update({ selfCalibrate: e.target.checked })}
                />
                Tự hiệu chuẩn và bình sai bổ sung (thử nghiệm)
              </label>
              <small>
                Chỉ áp dụng khi không nhập tiêu cự hoặc hệ số ống kính. Giữ nghiệm ban đầu nếu sai số trên nhóm điểm
                kiểm tra không giảm.
              </small>
              <small>
                Brown theo cạnh dài chuẩn hóa. Độ trượt ngang từ đầu đến cuối khung hình theo tỷ lệ cạnh dài. Giữ 0 nếu
                chưa hiệu chuẩn.
              </small>
              <div className="fly-grid">
                {(['k1', 'k2', 'p1', 'p2', 'skew'] as const).map((k) => (
                  <label key={k}>
                    {k === 'skew' ? 'Trượt dòng' : k}
                    <input
                      type="number"
                      min="-1"
                      max="1"
                      step="any"
                      value={p.lens?.[k] ?? 0}
                      onChange={(e) => {
                        const lens = { k1: 0, k2: 0, p1: 0, p2: 0, skew: 0, ...p.lens, [k]: +e.target.value };
                        update({ lens: Object.values(lens).some(Boolean) ? lens : undefined });
                      }}
                    />
                  </label>
                ))}
                <label>
                  Sai số GPS/RTK (m)
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={p.gpsSigma ?? 0}
                    onChange={(e) => update({ gpsSigma: +e.target.value || undefined })}
                  />
                </label>
                <label>
                  Sai số GCP (m)
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={p.gcpSigma ?? 0}
                    onChange={(e) => update({ gcpSigma: +e.target.value || undefined })}
                  />
                </label>
              </div>
              <small>
                Nhập sai số để tinh chỉnh tâm ảnh và điểm chung. Khi bật GPS, ưu tiên độ lệch chuẩn RTK cố định của từng
                ảnh nếu có. Khi phối hợp GPS, dùng GCP cùng hệ cao ellipsoid (mặc định 0,03 m cho GCP).
              </small>
            </details>
          )}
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
                          outputs: e.target.checked ? [...p.outputs, key] : p.outputs.filter((x) => x !== key),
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

export function BasicSettings({ params, change, gps }: {
  params: Params; change: (p: Params) => void; gps: boolean;
}) {
  const { profile: p, ref } = params;
  const target = p.stage === 'align' ? 'align' : ref.mode;
  return (
    <div className="fly-form fly-basic">
      <label>Chất lượng
        <select value={p.mode} onChange={e => {
          const mode = e.target.value as keyof typeof presets;
          const [side, threads, ram, tile] = presets[mode];
          change({ ...params, profile: { ...p, mode, side, tile,
            ...(native ? {threads, ram} : machine({...p, mode})) } });
        }}>
          <option value="low">Tiết kiệm</option>
          <option value="balanced">Cân bằng</option>
          <option value="high">Cao</option>
          {p.mode === 'custom' && <option value="custom" disabled>Tùy chỉnh</option>}
        </select>
      </label>
      <label>Sản phẩm
        <select value={target} onChange={e => {
          const value = e.target.value;
          if (value === 'align') return change({...params, profile:{...p, stage:'align'}});
          const mode = value as Params['ref']['mode'];
          change({...params, ref:{...ref, mode}, profile:{...p, stage:'full', websfm: !native && mode === 'gps',
            outputs: mode === 'relative' ? ['cloud','mesh'] : ['cloud','ortho','dsm','dtm','mesh']}});
        }}>
          <option value="gps" disabled={!gps}>Bản đồ trực ảnh và 3D</option>
          {ref.mode === 'gcp' && <option value="gcp">Bản đồ theo mốc đo</option>}
          <option value="relative">Đám mây 3D</option>
          <option value="align">Chỉ căn ảnh</option>
        </select>
      </label>
      <div>Tài nguyên <strong>{p.mode === 'custom' ? 'Tùy chỉnh' : p.accelerator === 'cpu' ? 'CPU' : 'Tự động'}</strong></div>
      <div>Hệ tọa độ <strong>{ref.mode === 'gps' ? 'Theo GPS ảnh' : ref.mode === 'gcp' ? 'EPSG ' + ref.epsg : 'Tương đối'}</strong></div>
      {!gps && ref.mode !== 'gcp' && <small>Cần GPS có độ cao hoặc mốc đo để tạo bản đồ.</small>}
    </div>
  );
}
