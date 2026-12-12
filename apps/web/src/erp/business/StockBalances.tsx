import { useEffect, useState } from 'react';
import { Alert, Button, Table } from '@arco-design/web-react';
import { apiUrl, useWorkbench } from '@openviet-framework/workbench';

type Balance = { warehouse: string; item: string; quantity: string };
type Report = { movements: number; rows: Balance[] };

export function StockBalances() {
  const { authToken, openSessionDialog } = useWorkbench();
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<{ token: string; revision: number; data?: Report; error?: string }>();
  useEffect(() => {
    if (!authToken) return;
    const controller = new AbortController();
    const token = authToken;
    async function load() {
      try {
        const response = await fetch(apiUrl('/api/erp/inventory/balances'), {
          signal: controller.signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + token },
        });
        if (!response.ok) throw Error('Không tải được tồn kho (HTTP ' + response.status + ').');
        const data: Report = await response.json();
        if (!controller.signal.aborted) setResult({ token, revision, data });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ token, revision, error: String(error) });
      }
    }
    void load();
    return () => controller.abort();
  }, [revision, authToken]);

  if (!authToken) return <Button onClick={openSessionDialog}>Đăng nhập để xem tồn kho</Button>;
  const current = result?.token === authToken && result.revision === revision ? result : undefined;
  return <section style={{ padding: 16, height: '100%', overflow: 'auto' }}>
    <Button onClick={() => refresh(n => n + 1)}>Cập nhật tồn kho</Button>
    {current?.error && <Alert type="error" content={current.error} />}
    {current?.data && <p>Tổng hợp từ {current.data.movements} phiếu đã duyệt trong phạm vi bạn được xem.</p>}
    <Table<Balance> size="small" loading={!current} data={current?.data?.rows ?? []}
      rowKey={row => JSON.stringify([row.warehouse, row.item])}
      columns={[
        { title: 'Kho', dataIndex: 'warehouse' },
        { title: 'Mã hàng', dataIndex: 'item' },
        { title: 'Số lượng tồn', dataIndex: 'quantity', align: 'right' },
      ]} />
  </section>;
}
