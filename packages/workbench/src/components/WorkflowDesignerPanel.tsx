import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Tag } from '@arco-design/web-react';
import { useWorkbench } from '../WorkbenchContext';
import type { DocumentState, WorkflowSpec, WorkflowStateSpec, WorkflowTransitionSpec } from '../types';

const DEFAULT_STATES: WorkflowStateSpec[] = [
  { name: 'draft', label: 'Bản nháp', doc_status: 'draft', is_initial: true, is_terminal: false },
  { name: 'pending_review', label: 'Chờ duyệt', doc_status: 'draft', is_initial: false, is_terminal: false },
  { name: 'approved', label: 'Đã phê duyệt', doc_status: 'submitted', is_initial: false, is_terminal: false },
  { name: 'cancelled', label: 'Đã hủy', doc_status: 'cancelled', is_initial: false, is_terminal: true },
];

const DEFAULT_TRANSITIONS: WorkflowTransitionSpec[] = [
  {
    action: 'submit_review',
    label: 'Gửi duyệt',
    from_state: 'draft',
    to_state: 'pending_review',
    allowed_roles: ['editor', 'admin'],
    forbid_creator: false,
    enforce_required_role: false,
    require_comment: false,
  },
  {
    action: 'approve',
    label: 'Phê duyệt',
    from_state: 'pending_review',
    to_state: 'approved',
    allowed_roles: ['approver', 'admin'],
    forbid_creator: true,
    enforce_required_role: false,
    require_comment: false,
  },
];

export function WorkflowDesignerPanel() {
  const { metadata, health, authToken, principal, openSessionDialog, refreshCustomDocTypes } =
    useWorkbench();
  const standaloneDocTypes = useMemo(
    () => metadata.getDocTypes().filter((d) => !d.is_child),
    [metadata]
  );

  const [selectedKey, setSelectedKey] = useState<string>(() => {
    const withWf = standaloneDocTypes.find((d) => d.workflow);
    const first = withWf ?? standaloneDocTypes[0];
    return first ? `${first.app}.${first.name}` : '';
  });
  const [routingRule, setRoutingRule] = useState('');
  const [states, setStates] = useState<WorkflowStateSpec[]>([]);
  const [transitions, setTransitions] = useState<WorkflowTransitionSpec[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const selectedDoc = useMemo(() => {
    const [app, name] = selectedKey.split('.');
    return standaloneDocTypes.find((d) => d.app === app && d.name === name) ?? standaloneDocTypes[0];
  }, [selectedKey, standaloneDocTypes]);

  useEffect(() => {
    if (!selectedDoc) return;
    setError('');
    setNotice('');
    if (selectedDoc.workflow) {
      setRoutingRule(selectedDoc.workflow.routing_rule ?? '');
      setStates(selectedDoc.workflow.states);
      setTransitions(selectedDoc.workflow.transitions);
    } else {
      setRoutingRule('');
      setStates([]);
      setTransitions([]);
    }
  }, [selectedDoc]);

  const isCustomEditable = Boolean(
    selectedDoc?.app === 'custom' &&
      health?.documents_enabled &&
      authToken &&
      principal?.roles.includes('admin')
  );

  const handleLoadTemplate = () => {
    setStates(DEFAULT_STATES);
    setTransitions(DEFAULT_TRANSITIONS);
  };

  const addState = () => {
    setStates((prev) => [
      ...prev,
      {
        name: `state_${prev.length + 1}`,
        label: `Trạng thái ${prev.length + 1}`,
        doc_status: 'draft',
        is_initial: prev.length === 0,
        is_terminal: false,
      },
    ]);
  };

  const addTransition = () => {
    const from = states[0]?.name ?? 'draft';
    const to = states[1]?.name ?? from;
    setTransitions((prev) => [
      ...prev,
      {
        action: `action_${prev.length + 1}`,
        label: `Thao tác ${prev.length + 1}`,
        from_state: from,
        to_state: to,
        allowed_roles: ['editor', 'admin'],
        forbid_creator: false,
        enforce_required_role: false,
        require_comment: false,
      },
    ]);
  };

  const handleSaveWorkflow = async () => {
    if (!selectedDoc || !isCustomEditable) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const nextWorkflow: WorkflowSpec | undefined =
        states.length > 0
          ? {
              version: (selectedDoc.workflow?.version ?? 0) + 1,
              routing_rule: routingRule.trim() || undefined,
              states,
              transitions,
            }
          : undefined;

      const updatedDoc = {
        ...selectedDoc,
        is_submittable: selectedDoc.is_submittable || states.some((s) => s.doc_status === 'submitted'),
        workflow: nextWorkflow,
      };
      // Strip `app` wrapper field before PUT /api/custom-doctypes/{name}
      const { app: _ignored, ...docPayload } = updatedDoc;
      void _ignored;

      const res = await fetch(`/api/custom-doctypes/${encodeURIComponent(selectedDoc.name)}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          doctype: docPayload,
          change_note: 'Updated workflow via Visual Workflow Designer',
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      await refreshCustomDocTypes();
      setNotice(`Đã lưu Workflow cho custom.${selectedDoc.name} (schema v${body.version}).`);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-h1">Visual Workflow Designer (SPEC 008)</h1>
          <p className="panel-subtitle">
            Trực quan hóa máy trạng thái phê duyệt cho mọi DocType và thiết kế trực tiếp trạng thái,
            chuyển bước, vai trò và quy tắc GoRules ZEN cho Custom DocType.
          </p>
        </div>
        {isCustomEditable && (
          <div className="panel-actions">
            <Button size="small" onClick={handleLoadTemplate}>
              Nạp mẫu 4 bước
            </Button>
            <Button size="small" type="primary" loading={saving} onClick={() => void handleSaveWorkflow()}>
              Lưu Workflow
            </Button>
          </div>
        )}
      </div>

      {error && <Alert type="error" className="panel-alert" content={error} />}
      {notice && <Alert type="success" className="panel-alert" content={notice} />}

      <div className="field-group" style={{ maxWidth: 420, marginBottom: 16 }}>
        <label className="field-label" htmlFor="wf-doctype-select">
          Chọn DocType
        </label>
        <select
          id="wf-doctype-select"
          className="control"
          value={selectedDoc ? `${selectedDoc.app}.${selectedDoc.name}` : ''}
          onChange={(e) => setSelectedKey(e.target.value)}
        >
          {standaloneDocTypes.map((d) => (
            <option key={`${d.app}.${d.name}`} value={`${d.app}.${d.name}`}>
              {d.label} ({d.app}.{d.name}){d.workflow ? ' · có Workflow' : ''}
            </option>
          ))}
        </select>
      </div>

      {selectedDoc && selectedDoc.app !== 'custom' && (
        <Alert
          type="info"
          className="panel-alert"
          content={`DocType tích hợp ${selectedDoc.app}.${selectedDoc.name} hiển thị ở chế độ chỉ đọc. Tạo Custom DocType trong DocType Builder để chỉnh sửa trực tiếp trên Designer.`}
        />
      )}

      {selectedDoc?.app === 'custom' && !isCustomEditable && (
        <Alert
          type="warning"
          className="panel-alert"
          content="Cần đăng nhập tài khoản admin để lưu chỉnh sửa Workflow."
          action={
            <Button size="mini" type="primary" onClick={openSessionDialog}>
              Đăng nhập
            </Button>
          }
        />
      )}

      {/* Visual State Diagram */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 12,
          padding: 16,
          background: '#f8fafc',
          border: '1px solid #e2e8f0',
          borderRadius: 8,
          marginBottom: 16,
        }}
      >
        {states.length === 0 ? (
          <span className="mono-muted">DocType này chưa khai báo Workflow.</span>
        ) : (
          states.map((st, idx) => (
            <div
              key={`${st.name}-${idx}`}
              style={{
                border: '1px solid #cbd5e1',
                borderRadius: 8,
                padding: '10px 14px',
                background: '#fff',
                minWidth: 160,
              }}
            >
              <div style={{ fontWeight: 600 }}>{st.label}</div>
              <code style={{ fontSize: 12 }}>{st.name}</code>
              <div style={{ marginTop: 6, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                <Tag
                  size="small"
                  color={
                    st.doc_status === 'submitted'
                      ? 'green'
                      : st.doc_status === 'cancelled'
                        ? 'red'
                        : 'orange'
                  }
                >
                  {st.doc_status}
                </Tag>
                {st.is_initial && (
                  <Tag size="small" color="arcoblue">
                    Initial
                  </Tag>
                )}
                {st.is_terminal && (
                  <Tag size="small" color="gray">
                    Terminal
                  </Tag>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* States table */}
      <div className="panel-header" style={{ marginBottom: 8 }}>
        <h2 className="panel-h2">Trạng thái ({states.length})</h2>
        {isCustomEditable && (
          <Button size="mini" onClick={addState}>
            + Thêm trạng thái
          </Button>
        )}
      </div>
      <div className="schema-table-wrap" style={{ marginBottom: 18 }}>
        <table className="schema-table">
          <thead>
            <tr>
              <th scope="col">Mã</th>
              <th scope="col">Nhãn</th>
              <th scope="col">DocStatus</th>
              <th scope="col">Khởi đầu</th>
              <th scope="col">Kết thúc</th>
              {isCustomEditable && <th scope="col">Xóa</th>}
            </tr>
          </thead>
          <tbody>
            {states.map((st, idx) => (
              <tr key={idx}>
                <td>
                  {isCustomEditable ? (
                    <input
                      className="control"
                      value={st.name}
                      onChange={(e) =>
                        setStates((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s))
                        )
                      }
                    />
                  ) : (
                    <code>{st.name}</code>
                  )}
                </td>
                <td>
                  {isCustomEditable ? (
                    <input
                      className="control"
                      value={st.label}
                      onChange={(e) =>
                        setStates((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, label: e.target.value } : s))
                        )
                      }
                    />
                  ) : (
                    st.label
                  )}
                </td>
                <td>
                  {isCustomEditable ? (
                    <select
                      className="control"
                      value={st.doc_status}
                      onChange={(e) =>
                        setStates((prev) =>
                          prev.map((s, i) =>
                            i === idx ? { ...s, doc_status: e.target.value as DocumentState } : s
                          )
                        )
                      }
                    >
                      <option value="draft">draft</option>
                      <option value="submitted">submitted</option>
                      <option value="cancelled">cancelled</option>
                    </select>
                  ) : (
                    <code>{st.doc_status}</code>
                  )}
                </td>
                <td>
                  <input
                    type="checkbox"
                    disabled={!isCustomEditable}
                    checked={st.is_initial}
                    onChange={(e) =>
                      setStates((prev) =>
                        prev.map((s, i) => ({ ...s, is_initial: i === idx ? e.target.checked : false }))
                      )
                    }
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    disabled={!isCustomEditable}
                    checked={st.is_terminal}
                    onChange={(e) =>
                      setStates((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, is_terminal: e.target.checked } : s))
                      )
                    }
                  />
                </td>
                {isCustomEditable && (
                  <td>
                    <Button
                      size="mini"
                      status="danger"
                      onClick={() => setStates((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      Xóa
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Transitions table */}
      <div className="panel-header" style={{ marginBottom: 8 }}>
        <h2 className="panel-h2">Chuyển bước ({transitions.length})</h2>
        {isCustomEditable && (
          <Button size="mini" onClick={addTransition} disabled={states.length === 0}>
            + Thêm chuyển bước
          </Button>
        )}
      </div>
      <div className="schema-table-wrap">
        <table className="schema-table">
          <thead>
            <tr>
              <th scope="col">Action</th>
              <th scope="col">Nhãn</th>
              <th scope="col">Từ</th>
              <th scope="col">Tới</th>
              <th scope="col">Vai trò</th>
              <th scope="col">Cấm tự duyệt / Ghi chú</th>
              {isCustomEditable && <th scope="col">Xóa</th>}
            </tr>
          </thead>
          <tbody>
            {transitions.map((tr, idx) => (
              <tr key={idx}>
                <td>
                  {isCustomEditable ? (
                    <input
                      className="control"
                      value={tr.action}
                      onChange={(e) =>
                        setTransitions((prev) =>
                          prev.map((t, i) => (i === idx ? { ...t, action: e.target.value } : t))
                        )
                      }
                    />
                  ) : (
                    <code>{tr.action}</code>
                  )}
                </td>
                <td>
                  {isCustomEditable ? (
                    <input
                      className="control"
                      value={tr.label}
                      onChange={(e) =>
                        setTransitions((prev) =>
                          prev.map((t, i) => (i === idx ? { ...t, label: e.target.value } : t))
                        )
                      }
                    />
                  ) : (
                    tr.label
                  )}
                </td>
                <td>
                  <code>{tr.from_state}</code>
                </td>
                <td>
                  <code>{tr.to_state}</code>
                </td>
                <td>{tr.allowed_roles.join(', ')}</td>
                <td>
                  {tr.forbid_creator ? 'SoD ' : ''}
                  {tr.require_comment ? 'Bắt buộc ghi chú' : ''}
                  {!tr.forbid_creator && !tr.require_comment ? '—' : ''}
                </td>
                {isCustomEditable && (
                  <td>
                    <Button
                      size="mini"
                      status="danger"
                      onClick={() => setTransitions((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      Xóa
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
