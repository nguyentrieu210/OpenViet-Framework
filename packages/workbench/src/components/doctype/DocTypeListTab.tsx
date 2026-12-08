import React from 'react';
import { Alert, Button, Spin, Tag } from '@arco-design/web-react';
import type { DocumentRecord, FieldMetadata, ListResult, RegisteredDocType } from '../../types';
import { statusTagColor } from './formHelpers';

interface DocTypeListTabProps {
  baseId: string;
  doc: RegisteredDocType;
  tenantId?: string;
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

export function DocTypeListTab({
  baseId,
  doc,
  tenantId,
  statusFilter,
  onStatusFilterChange,
  listLoading,
  listError,
  listResult,
  listColumns,
  showDocNoColumn,
  showWorkflowColumn,
  workflowStateLabel,
  onRefresh,
  onCreateNew,
  onOpenRecord,
}: DocTypeListTabProps) {
  return (
    <>
      <div className="list-toolbar">
        <div className="list-filters">
          <label htmlFor={`${baseId}-status`} className="field-label">
            Trạng thái:
          </label>
          <select
            id={`${baseId}-status`}
            className="control control-inline"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value)}
          >
            <option value="all">Tất cả</option>
            <option value="draft">Draft</option>
            <option value="submitted">Submitted</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
        <div className="panel-actions">
          <Button size="small" onClick={onRefresh} loading={listLoading}>
            Làm mới
          </Button>
          <Button size="small" type="primary" onClick={onCreateNew}>
            + Tạo {doc.label}
          </Button>
        </div>
      </div>

      {listError && <Alert type="error" className="panel-alert" content={listError} />}

      {listLoading && !listResult ? (
        <div className="panel-center">
          <Spin tip="Đang tải danh sách bản ghi..." />
        </div>
      ) : (
        <div className="schema-table-wrap">
          <table className="schema-table">
            <caption>
              Danh sách bản ghi {doc.app}.{doc.name} (Tenant: {tenantId})
            </caption>
            <thead>
              <tr>
                {showDocNoColumn && <th scope="col">Số chứng từ</th>}
                {listColumns.map((col) => (
                  <th key={col.name} scope="col">
                    {col.label}
                  </th>
                ))}
                <th scope="col">Trạng thái</th>
                {showWorkflowColumn && <th scope="col">Quy trình</th>}
                <th scope="col">Phiên bản</th>
                <th scope="col">Cập nhật</th>
                <th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {!listResult || listResult.items.length === 0 ? (
                <tr>
                  <td
                    colSpan={
                      listColumns.length +
                      4 +
                      (showDocNoColumn ? 1 : 0) +
                      (showWorkflowColumn ? 1 : 0)
                    }
                    className="table-empty-cell"
                  >
                    Chưa có bản ghi nào. Nhấn &ldquo;+ Tạo {doc.label}&rdquo; để khởi tạo bản nháp
                    đầu tiên.
                  </td>
                </tr>
              ) : (
                listResult.items.map((row) => (
                  <tr key={row.id}>
                    {showDocNoColumn && (
                      <td>
                        <code>{row.doc_no ?? '—'}</code>
                      </td>
                    )}
                    {listColumns.map((col) => {
                      const val = row.data[col.name];
                      const formatted =
                        val === undefined || val === null
                          ? '—'
                          : typeof val === 'boolean'
                            ? val
                              ? 'Có'
                              : 'Không'
                            : String(val);
                      return <td key={col.name}>{formatted}</td>;
                    })}
                    <td>
                      <Tag color={statusTagColor(row.status)} size="small">
                        {row.status}
                      </Tag>
                    </td>
                    {showWorkflowColumn && (
                      <td>
                        <Tag color="arcoblue" size="small">
                          {workflowStateLabel(row.workflow_state)}
                        </Tag>
                      </td>
                    )}
                    <td>
                      <code>v{row.version}</code>
                    </td>
                    <td className="mono-muted">
                      {new Date(row.updated_at).toLocaleString('vi-VN')}
                    </td>
                    <td>
                      <Button size="mini" onClick={() => onOpenRecord(row)}>
                        Mở
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
