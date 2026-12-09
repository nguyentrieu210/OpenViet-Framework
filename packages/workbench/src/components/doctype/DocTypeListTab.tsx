import React, { useMemo, useState } from 'react';
import { Alert, Button, Spin, Tag } from '@arco-design/web-react';
import { IconDown, IconUp, IconList, IconDownload, IconRefresh } from '@arco-design/web-react/icon';
import type { DocumentRecord, FieldMetadata, ListResult, RegisteredDocType } from '../../types';
import { normalizeSearchText } from '../../registries';
import { statusTagColor } from './formHelpers';

interface DocTypeListTabProps {
  baseId: string;
  doc: RegisteredDocType;
  tenantId?: string;
  studioMode?: boolean;
  statusFilter: string;
  onStatusFilterChange: (next: string) => void;
  listLoading: boolean;
  listError: string;
  listResult: ListResult | null;
  listColumns: FieldMetadata[];
  showDocNoColumn: boolean;
  showWorkflowColumn: boolean;
  workflowStateLabel: (stateName?: string) => string;
  onRefresh: () => void;
  onCreateNew: () => void;
  onOpenRecord: (record: DocumentRecord) => void;
}

const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });
const statusLabels: Record<string, string> = { draft: 'Nháp', submitted: 'Đã duyệt', cancelled: 'Đã hủy' };
const decimalPattern = /^[-+]?\d+(?:\.\d+)?$/;

function formatted(value: unknown): string {
  return value == null ? '—' : typeof value === 'boolean' ? (value ? 'Có' : 'Không') : String(value);
}

function compareValues(left: unknown, right: unknown, type: string): number {
  if (left == null || right == null) return left == null ? (right == null ? 0 : 1) : -1;
  if (type === 'integer' && typeof left === 'number' && typeof right === 'number') return left - right;
  if (type === 'decimal' && typeof left === 'string' && typeof right === 'string' &&
      left.length <= 42 && right.length <= 42 && decimalPattern.test(left) && decimalPattern.test(right)) {
    const scale = Math.max(left.split('.')[1]?.length ?? 0, right.split('.')[1]?.length ?? 0);
    const exact = (raw: string) => {
      const [whole, fraction = ''] = raw.replace(/^[-+]/, '').split('.');
      return BigInt(whole + fraction.padEnd(scale, '0')) * (raw.startsWith('-') ? -1n : 1n);
    };
    const a = exact(left), b = exact(right);
    return a < b ? -1 : a > b ? 1 : 0;
  }
  return collator.compare(formatted(left), formatted(right));
}

function csvCell(raw: unknown, type = 'text'): string {
  let value = raw == null ? '' : formatted(raw);
  const safeNumeric = (type === 'integer' || type === 'decimal') && decimalPattern.test(value);
  if (!safeNumeric && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value)) value = "'" + value;
  return '"' + value.replace(/"/g, '""') + '"';
}

export function DocTypeListTab({
  baseId, doc, tenantId, studioMode, statusFilter, onStatusFilterChange,
  listLoading, listError, listResult, listColumns, showDocNoColumn, showWorkflowColumn,
  workflowStateLabel, onRefresh, onCreateNew, onOpenRecord,
}: DocTypeListTabProps) {
  const [query, setQuery] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [sort, setSort] = useState<{ field: string; descending: boolean } | null>(null);
  const columns = listColumns.filter((col) => !hidden.has(col.name));
  const visibleRows = useMemo(() => {
    const needle = normalizeSearchText(query);
    const rows = (listResult?.items ?? []).filter((row) => {
      if (!needle) return true;
      // Search only fields already returned and displayed by the authorized API.
      const values = [row.doc_no, statusLabels[row.status], ...listColumns.filter(c => !hidden.has(c.name)).map(c => formatted(row.data[c.name]))];
      return normalizeSearchText(values.join(' ')).includes(needle);
    });
    const col = sort && listColumns.find((c) => c.name === sort.field && !hidden.has(c.name));
    if (col && sort) {
      rows.sort((a, b) => (sort.descending ? -1 : 1) * compareValues(a.data[col.name], b.data[col.name], col.field_type));
    }
    return rows;
  }, [listResult, query, sort, listColumns, hidden]);

  function toggleColumn(name: string) {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  }
  function toggleSort(name: string) {
    setSort((prev) => ({ field: name, descending: prev?.field === name ? !prev.descending : false }));
  }
  function exportCsv() {
    const header = [
      ...(showDocNoColumn ? ['Số chứng từ'] : []), ...columns.map(c => c.label),
      'Trạng thái', ...(showWorkflowColumn ? ['Quy trình'] : []),
    ].map(v => csvCell(v)).join(',');
    const lines = visibleRows.map(row => [
      ...(showDocNoColumn ? [csvCell(row.doc_no)] : []),
      ...columns.map(c => csvCell(row.data[c.name], c.field_type)),
      csvCell(statusLabels[row.status] ?? row.status),
      ...(showWorkflowColumn ? [csvCell(workflowStateLabel(row.workflow_state))] : []),
    ].join(','));
    const url = URL.createObjectURL(new Blob(['\uFEFF' + [header, ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = doc.name + '-page.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const fixedColumnCount = 3 + (studioMode ? 1 : 0) + (showDocNoColumn ? 1 : 0) + (showWorkflowColumn ? 1 : 0);
  return (
    <>
      <div className="wb-grid-toolbar">
        <input type="search" className="control control-inline wb-grid-search"
          aria-label="Tìm trong trang dữ liệu" placeholder="Tìm trong trang dữ liệu..." value={query}
          onChange={(e) => setQuery(e.target.value)} />
        <select id={baseId + '-status'} className="control control-inline" aria-label="Trạng thái"
          value={statusFilter} onChange={(e) => onStatusFilterChange(e.target.value)}>
          <option value="all">Tất cả trạng thái</option>
          <option value="draft">Nháp</option>
          <option value="submitted">Đã duyệt</option>
          <option value="cancelled">Đã hủy</option>
        </select>
        <div className="wb-grid-tools">
          <details className="wb-column-picker">
            <summary><IconList aria-hidden="true" /> Cột</summary>
            <div className="wb-column-picker-content">
              <strong>Hiển thị cột</strong>
              {listColumns.map(col => (
                <label key={col.name}>
                  <input type="checkbox" checked={!hidden.has(col.name)}
                    onChange={() => toggleColumn(col.name)} /> {col.label}
                </label>
              ))}
              <Button size="mini" onClick={() => setHidden(new Set())}>Mặc định</Button>
            </div>
          </details>
          <Button size="small" icon={<IconDownload />} onClick={exportCsv}
            disabled={visibleRows.length === 0} title="Chỉ xuất dữ liệu đang hiển thị trong trang">CSV</Button>
          <Button size="small" icon={<IconRefresh />} onClick={onRefresh} loading={listLoading}>Làm mới</Button>
          <Button size="small" type="primary" onClick={onCreateNew}>+ Tạo mới</Button>
        </div>
      </div>
      {listError && <Alert type="error" className="panel-alert" content={listError} />}
      {listLoading && !listResult ? (
        <div className="panel-center"><Spin tip="Đang tải danh sách bản ghi..." /></div>
      ) : (
        <>
          <div className="schema-table-wrap">
            <table className="schema-table wb-data-grid">
              <caption className="visually-hidden">
                {studioMode ? doc.app + '.' + doc.name + ' (Tenant: ' + tenantId + ')' : 'Danh sách ' + doc.label}
              </caption>
              <thead>
                <tr>
                  {showDocNoColumn && <th scope="col">Số chứng từ</th>}
                  {columns.map(col => (
                    <th key={col.name} scope="col" aria-sort={sort?.field === col.name ? (sort.descending ? 'descending' : 'ascending') : 'none'}>
                      <button type="button" className="wb-sort-header" onClick={() => toggleSort(col.name)}>
                        {col.label}{sort?.field === col.name ? (sort.descending ? <IconDown /> : <IconUp />) : <span className="wb-sort-indicator">↕</span>}
                      </button>
                    </th>
                  ))}
                  <th scope="col">Trạng thái</th>
                  {showWorkflowColumn && <th scope="col">Quy trình</th>}
                  {studioMode && <th scope="col">Phiên bản</th>}
                  <th scope="col">Cập nhật</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.length === 0 ? (
                  <tr><td colSpan={columns.length + fixedColumnCount} className="table-empty-cell">
                    {query ? 'Không có bản ghi phù hợp trong trang.' : 'Chưa có bản ghi nào. Tạo bản nháp để bắt đầu.'}
                  </td></tr>
                ) : visibleRows.map(row => (
                  <tr key={row.id}>
                    {showDocNoColumn && <td><code>{row.doc_no ?? '—'}</code></td>}
                    {columns.map(col => <td key={col.name} className={col.field_type === 'decimal' || col.field_type === 'integer' ? 'wb-numeric-cell' : undefined}>{formatted(row.data[col.name])}</td>)}
                    <td><Tag color={statusTagColor(row.status)} size="small">{studioMode ? row.status : statusLabels[row.status] ?? row.status}</Tag></td>
                    {showWorkflowColumn && <td><Tag color="arcoblue" size="small">{workflowStateLabel(row.workflow_state)}</Tag></td>}
                    {studioMode && <td><code>v{row.version}</code></td>}
                    <td className="mono-muted">{new Date(row.updated_at).toLocaleString('vi-VN')}</td>
                    <td><Button size="mini" onClick={() => onOpenRecord(row)}>Mở</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="wb-grid-count" aria-live="polite">
            Hiển thị {visibleRows.length}/{listResult?.items.length ?? 0} bản ghi trong trang · Tổng {listResult?.total ?? 0}
            {(listResult?.total ?? 0) > (listResult?.items.length ?? 0) ? ' · Tìm kiếm, sắp xếp và CSV chỉ áp dụng cho trang đã tải.' : ''}
          </div>
        </>
      )}
    </>
  );
}
