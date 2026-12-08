import React from 'react';
import { Alert, Spin, Tag } from '@arco-design/web-react';
import type { AuditEntry, DocumentRecord, RegisteredDocType } from '../../types';

interface DocTypeAuditViewProps {
  activeRecord: DocumentRecord;
  audits: AuditEntry[];
  auditLoading: boolean;
  auditError: string;
}

export function DocTypeAuditView({
  activeRecord,
  audits,
  auditLoading,
  auditError,
}: DocTypeAuditViewProps) {
  return (
    <>
      {auditError && <Alert type="error" className="panel-alert" content={auditError} />}
      {auditLoading ? (
        <Spin tip="Đang tải lịch sử audit..." />
      ) : (
        <div className="schema-table-wrap">
          <table className="schema-table">
            <caption>Nhật ký thay đổi bất biến cho chứng từ {activeRecord.id}</caption>
            <thead>
              <tr>
                <th scope="col">Phiên bản</th>
                <th scope="col">Hành động</th>
                <th scope="col">Người thực hiện</th>
                <th scope="col">Ghi chú</th>
                <th scope="col">Thời điểm</th>
                <th scope="col">Snapshot</th>
              </tr>
            </thead>
            <tbody>
              {audits.map((entry) => (
                <tr key={entry.version}>
                  <td>
                    <code>v{entry.version}</code>
                  </td>
                  <td>
                    <Tag size="small">{entry.action}</Tag>
                  </td>
                  <td>
                    <code>{entry.actor_id}</code>
                  </td>
                  <td>{entry.comment ?? '—'}</td>
                  <td className="mono-muted">
                    {new Date(entry.created_at).toLocaleString('vi-VN')}
                  </td>
                  <td>
                    <code className="audit-json">{JSON.stringify(entry.data_snapshot)}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

interface DocTypeSchemaViewProps {
  doc: RegisteredDocType;
}

export function DocTypeSchemaView({ doc }: DocTypeSchemaViewProps) {
  return (
    <>
      <div className="schema-table-wrap">
        <table className="schema-table">
          <caption>
            Định nghĩa trường của {doc.app}.{doc.name} (phiên bản {doc.version}
            {doc.naming_series ? ` · series ${doc.naming_series}` : ''}
            {doc.title_field ? ` · title_field=${doc.title_field}` : ''})
          </caption>
          <thead>
            <tr>
              <th scope="col">Tên trường</th>
              <th scope="col">Nhãn</th>
              <th scope="col">Kiểu</th>
              <th scope="col">Nhóm</th>
              <th scope="col">Bắt buộc</th>
              <th scope="col">Ràng buộc / Mặc định</th>
            </tr>
          </thead>
          <tbody>
            {doc.fields.map((f) => {
              const notes: string[] = [];
              if (f.unique) notes.push('unique');
              if (f.read_only) notes.push('read_only');
              if (f.in_list_view) notes.push('in_list_view');
              if (f.scale !== undefined) notes.push(`scale=${f.scale}`);
              if (f.target_doctype) notes.push(`link→${f.target_doctype}`);
              if (f.child_doctype) notes.push(`table→${f.child_doctype}`);
              if (f.options && f.options.length > 0) {
                notes.push(`options=[${f.options.join(', ')}]`);
              }
              if (f.default !== undefined) {
                notes.push(`default=${JSON.stringify(f.default)}`);
              }
              return (
                <tr key={f.name}>
                  <td>
                    <code>{f.name}</code>
                  </td>
                  <td>{f.label}</td>
                  <td>
                    <code>{f.field_type}</code>
                  </td>
                  <td>{f.section ?? 'Thông tin chung'}</td>
                  <td>{f.required ? 'Có' : 'Không'}</td>
                  <td>{notes.length > 0 ? notes.join(' · ') : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {doc.workflow && (
        <div className="workflow-meta-box">
          <h3 className="panel-h2">
            Quy trình phê duyệt (Workflow v{doc.workflow.version}
            {doc.workflow.routing_rule ? ` · ZEN rule: ${doc.workflow.routing_rule}` : ''})
          </h3>
          <div className="schema-table-wrap">
            <table className="schema-table">
              <caption>Danh sách chuyển trạng thái hợp lệ</caption>
              <thead>
                <tr>
                  <th scope="col">Hành động</th>
                  <th scope="col">Từ trạng thái</th>
                  <th scope="col">Tới trạng thái</th>
                  <th scope="col">Vai trò được phép</th>
                  <th scope="col">Ràng buộc</th>
                </tr>
              </thead>
              <tbody>
                {doc.workflow.transitions.map((tr) => {
                  const flags: string[] = [];
                  if (tr.forbid_creator) flags.push('cấm người tạo tự duyệt');
                  if (tr.enforce_required_role) flags.push('theo cấp duyệt ZEN');
                  if (tr.require_comment) flags.push('bắt buộc ghi chú');
                  return (
                    <tr key={`${tr.from_state}-${tr.action}`}>
                      <td>
                        <strong>{tr.label}</strong> (<code>{tr.action}</code>)
                      </td>
                      <td>
                        <code>{tr.from_state}</code>
                      </td>
                      <td>
                        <code>{tr.to_state}</code>
                      </td>
                      <td>{tr.allowed_roles.join(', ')}</td>
                      <td>{flags.length > 0 ? flags.join(' · ') : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
