import type { Params, Profile } from './project';
const presets = { low: [960, 2, 2, 480], balanced: [1800, 4, 4, 768], high: [3200, 8, 8, 1024] };
const modes = { low: 'Tiết kiệm', balanced: 'Cân bằng', high: 'Chất lượng cao', custom: 'Tùy chỉnh' };
const outputs = {
  cloud: 'Đám mây màu PLY',
  ortho: 'Ảnh trực giao',
  dsm: 'Mô hình bề mặt DSM',
  dtm: 'Địa hình ước tính DTM',
  mesh: 'Lưới OBJ phủ ảnh',
};
export function Settings({ params, change }: { params: Params; change: (v: Params) => void }) {
  const { profile: p, ref } = params;
  const update = (patch: Partial<Profile>) => change({ ...params, profile: { ...p, ...patch } });
  return (
    <div className="fly-form">
      <h3>Hiệu năng CPU</h3>
      <div className="fly-modes">
        {Object.entries(modes).map(([key, title]) => (
          <button
            key={key}
            aria-pressed={p.mode === key}
            onClick={() => {
              const mode = key as Profile['mode'];
              if (mode === 'custom') return update({ mode });
              const [side, threads, ram, tile] = presets[mode];
              update({ mode, side, threads, ram, tile });
            }}
          >
            {title}
          </button>
        ))}
      </div>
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
      <small>Ứng dụng điều chỉnh theo tài nguyên còn trống. Báo cáo ghi cấu hình đã chạy.</small>
      <h3>Căn ảnh bằng COLMAP</h3>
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
      {p.stage === 'full' && (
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
    </div>
  );
}
