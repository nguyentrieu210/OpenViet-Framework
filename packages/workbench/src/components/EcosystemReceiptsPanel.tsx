import React, { useState } from 'react';
import { Alert, Button, Spin } from '@arco-design/web-react';
import { useResource } from '../websiteContent';

const sourcesPath = '/api/admin/ecosystem/sources';
const latestLimit = 50;

interface EventSource {
  id: string;
  source: string;
}

interface EventReceipt {
  event_id: string;
  received_at: string;
}

export function EcosystemReceiptsPanel({ token }: { token: string }) {
  const sources = useResource<EventSource[]>(sourcesPath, token);
  const [selection, setSelection] = useState('');
  const available = sources.data ?? [];
  const selected = available.find(source => source.id === selection);

  return <section aria-label="Biên nhận sự kiện">
    <div className="panel-actions" style={{ marginBottom: 12 }}>
      <label className="field-group">
        <span className="field-label">Nguồn sự kiện</span>
        <select className="control" value={selected?.id ?? ''} disabled={!available.length} onChange={event => setSelection(event.target.value)}>
          <option value="">Chọn nguồn sự kiện…</option>
          {available.map(source => <option key={source.id} value={source.id}>
            {source.source}{available.some(other => other.source === source.source && other.id !== source.id) ? ` (${source.id})` : ''}
          </option>)}
        </select>
      </label>
      <Button size="small" loading={sources.loading} onClick={sources.refresh}>Làm mới biên nhận</Button>
    </div>
    {sources.loading && <div role="status"><Spin tip="Đang tải nguồn sự kiện…" /></div>}
    {sources.error && <Alert type="error" content="Không thể đọc danh sách nguồn sự kiện. Kiểm tra phiên làm việc rồi thử lại." />}
    {!sources.loading && !sources.error && !available.length && <p>Chưa có nguồn sự kiện nào trong tổ chức này.</p>}
    {selected && <Receipts key={selected.id} sourceId={selected.id} token={token} />}
  </section>;
}

function Receipts({ sourceId, token }: { sourceId: string; token: string }) {
  const path = `${sourcesPath}/${encodeURIComponent(sourceId)}/receipts?limit=${latestLimit}`;
  const receipts = useResource<EventReceipt[]>(path, token);
  if (receipts.loading) return <div role="status"><Spin tip="Đang tải biên nhận…" /></div>;
  if (receipts.error) return <Alert type="error" content={receipts.errorStatus === 404
    ? 'Nguồn sự kiện không còn khả dụng. Làm mới danh sách nguồn để tiếp tục.'
    : 'Không thể đọc biên nhận. Kiểm tra phiên làm việc rồi thử lại.'} />;
  if (!receipts.data?.length) return <p>Nguồn này chưa có biên nhận.</p>;

  return <div className="schema-table-wrap">
    <table className="schema-table">
      <caption>Tối đa {latestLimit} biên nhận gần nhất</caption>
      <thead><tr><th scope="col">Mã sự kiện</th><th scope="col">Thời điểm nhận</th></tr></thead>
      <tbody>{receipts.data.map(receipt => <tr key={receipt.event_id}>
        <td><code>{receipt.event_id}</code></td>
        <td><time dateTime={receipt.received_at}>{new Date(receipt.received_at).toLocaleString('vi-VN')}</time></td>
      </tr>)}</tbody>
    </table>
  </div>;
}
