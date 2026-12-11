import { principalHasRole } from "../roles";
import React, { useEffect, useMemo, useState } from "react";
import { Alert, Button, Tag } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import type {
  RegisteredDocType,
  WorkflowSpec,
  WorkflowStateSpec,
  WorkflowTransitionSpec,
} from "../types";
import { ConditionEditor } from "./ConditionEditor";
import { useRoleCatalog } from "../roles";
import { responseJson } from "../dataQuery";

const template: WorkflowSpec = {
  version: 1,
  states: [
    {
      name: "draft",
      label: "Bản nháp",
      doc_status: "draft",
      is_initial: true,
      is_terminal: false,
    },
    {
      name: "pending_review",
      label: "Chờ duyệt",
      doc_status: "draft",
      is_initial: false,
      is_terminal: false,
    },
    {
      name: "approved",
      label: "Đã phê duyệt",
      doc_status: "submitted",
      is_initial: false,
      is_terminal: false,
    },
    {
      name: "cancelled",
      label: "Đã hủy",
      doc_status: "cancelled",
      is_initial: false,
      is_terminal: true,
    },
  ],
  transitions: [
    {
      action: "submit_review",
      label: "Gửi duyệt",
      from_state: "draft",
      to_state: "pending_review",
      allowed_roles: ["editor", "admin"],
      forbid_creator: false,
      enforce_required_role: false,
      require_comment: false,
    },
    {
      action: "approve",
      label: "Phê duyệt",
      from_state: "pending_review",
      to_state: "approved",
      allowed_roles: ["approver", "admin"],
      forbid_creator: true,
      enforce_required_role: false,
      require_comment: false,
    },
    {
      action: "cancel",
      label: "Hủy",
      from_state: "approved",
      to_state: "cancelled",
      allowed_roles: ["approver", "admin"],
      forbid_creator: false,
      enforce_required_role: false,
      require_comment: true,
    },
  ],
};
const surveyExpenseTemplate: WorkflowSpec = {
  ...template,
  transitions: [
    ...template.transitions,
    {
      action: "request_changes",
      label: "Yêu cầu bổ sung thông tin khảo sát",
      from_state: "pending_review",
      to_state: "draft",
      allowed_roles: ["approver", "admin"],
      forbid_creator: true,
      enforce_required_role: false,
      require_comment: true,
    },
  ],
};

export function WorkflowDesignerPanel() {
  const { metadata, authToken, principal, health, refreshCustomDocTypes } =
    useWorkbench();
  const docs = useMemo(
    () => metadata.getDocTypes().filter((d) => !d.is_child),
    [metadata],
  );
  const [key, setKey] = useState("");
  const [baseDoc, setBaseDoc] = useState<RegisteredDocType | null>(null);
  const [workflow, setWorkflow] = useState<WorkflowSpec>({
    version: 1,
    states: [],
    transitions: [],
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { roles, error: rolesError } = useRoleCatalog(authToken);
  const doc = docs.find((d) => d.app + "." + d.name === key) ?? docs[0];
  const editable = Boolean(
    doc?.app === "custom" &&
      authToken &&
      health?.documents_enabled &&
      principalHasRole(principal, "admin"),
  );
  useEffect(() => {
    if (!doc) return;
    setBaseDoc(doc);
    setWorkflow(
      structuredClone(
        doc.workflow ?? { version: 1, states: [], transitions: [] },
      ),
    );
  }, [doc]);
  const enabledRoles = roles.filter((r) => r.enabled);
  function loadSurveyExpenseTemplate() {
    if (!editable || !doc) return;
    if (workflow.states.length && !window.confirm("Thay quy trình đang soạn bằng mẫu chi khảo sát?")) return;
    setWorkflow(structuredClone(surveyExpenseTemplate));
    setError("");
    setNotice("Đã nạp mẫu để xem trước. Kiểm tra vai trò và chọn Lưu Workflow để áp dụng.");
  }
  function updateState(index: number, patch: Partial<WorkflowStateSpec>) {
    setWorkflow((prev) => {
      const old = prev.states[index].name;
      const states = prev.states.map((state, i) =>
        i === index
          ? { ...state, ...patch }
          : patch.is_initial
            ? { ...state, is_initial: false }
            : state,
      );
      const transitions = patch.name
        ? prev.transitions.map((tr) => ({
            ...tr,
            from_state: tr.from_state === old ? patch.name! : tr.from_state,
            to_state: tr.to_state === old ? patch.name! : tr.to_state,
          }))
        : prev.transitions;
      return { ...prev, states, transitions };
    });
  }
  function updateTransition(
    index: number,
    patch: Partial<WorkflowTransitionSpec>,
  ) {
    setWorkflow((prev) => ({
      ...prev,
      transitions: prev.transitions.map((t, i) =>
        i === index ? { ...t, ...patch } : t,
      ),
    }));
  }
  function deleteState(index: number) {
    const name = workflow.states[index].name;
    if (
      workflow.transitions.some(
        (t) => t.from_state === name || t.to_state === name,
      ) &&
      !window.confirm("Xóa trạng thái này và các chuyển bước liên quan?")
    )
      return;
    setWorkflow({
      ...workflow,
      states: workflow.states.filter((_, i) => i !== index),
      transitions: workflow.transitions.filter(
        (t) => t.from_state !== name && t.to_state !== name,
      ),
    });
  }
  function validate() {
    if (!workflow.states.length || !workflow.transitions.length)
      throw new Error("Quy trình cần trạng thái và ít nhất một chuyển bước.");
    if (workflow.states.filter((s) => s.is_initial).length !== 1)
      throw new Error("Chọn đúng một trạng thái bắt đầu.");
    const stateNames = new Set<string>();
    for (const state of workflow.states) {
      if (
        !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(state.name) ||
        !state.label.trim() ||
        stateNames.has(state.name)
      )
        throw new Error("Tên trạng thái không hợp lệ hoặc bị trùng.");
      if (
        state.is_initial &&
        (state.doc_status !== "draft" || state.is_terminal)
      )
        throw new Error(
          "Trạng thái bắt đầu phải là bản nháp và chưa kết thúc.",
        );
      stateNames.add(state.name);
    }
    const actions = new Set<string>();
    for (const tr of workflow.transitions) {
      if (
        !tr.action.trim() ||
        !tr.label.trim() ||
        !stateNames.has(tr.from_state) ||
        !stateNames.has(tr.to_state) ||
        !tr.allowed_roles.length
      )
        throw new Error(
          "Hoàn thiện thao tác, trạng thái và vai trò cho mọi chuyển bước.",
        );
      const identity = tr.from_state + ":" + tr.action;
      if (actions.has(identity))
        throw new Error("Trùng thao tác tại một trạng thái.");
      actions.add(identity);
      if (workflow.states.find((s) => s.name === tr.from_state)?.is_terminal)
        throw new Error("Không tạo chuyển bước đi ra từ trạng thái kết thúc.");
    }
    const routing = workflow.routing_rules ?? [];
    if (
      routing.some(
        (r, i) =>
          !r.required_role ||
          (!r.conditions.length && i !== routing.length - 1),
      )
    )
      throw new Error(
        "Quy tắc định tuyến cần vai trò; điều kiện mặc định chỉ đặt cuối.",
      );
  }
  async function save() {
    if (!editable || !doc || !baseDoc || baseDoc.name !== doc.name || baseDoc.app !== doc.app)
      return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      validate();
      const { app: _app, ...metadataDoc } = baseDoc;
      const next = { ...workflow, version: (baseDoc.workflow?.version ?? 0) + 1 };
      if (next.routing_rules?.length) delete next.routing_rule;
      else delete next.routing_rules;
      const saved = await responseJson<{ version: number }>(
        await fetch("/api/custom-doctypes/" + encodeURIComponent(doc.name), {
          method: "PUT",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            expected_version: baseDoc.version,
            doctype: {
              ...metadataDoc,
              is_submittable:
                baseDoc.is_submittable ||
                next.states.some((s) => s.doc_status === "submitted"),
              workflow: next,
            },
            change_note:
              "Cập nhật cấu hình quy trình",
          }),
        }),
      );
      await refreshCustomDocTypes();
      setNotice("Đã lưu workflow · schema v" + saved.version);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const routes = workflow.routing_rules ?? [];
  return (
    <section className="panel">
      <div className="panel-title-row">
        <div>
          <h1 className="panel-h1">Workflow Designer</h1>
          <p className="panel-subtitle">
            Trạng thái, vai trò, điều kiện chuyển bước và cấp phê duyệt.
          </p>
        </div>
        <div className="panel-actions">
          <Button
            size="small"
            disabled={!editable}
            onClick={() => setWorkflow(structuredClone(template))}
          >
            Nạp mẫu 4 bước
          </Button>
          <Button size="small" disabled={!editable || busy} onClick={loadSurveyExpenseTemplate}>
            Mẫu chi khảo sát
          </Button>
          <Button
            size="small"
            type="primary"
            disabled={!editable}
            loading={busy}
            onClick={() => void save()}
          >
            Lưu Workflow
          </Button>
        </div>
      </div>
      <label>
        DocType
        <select
          className="control"
          aria-label="DocType quy trình"
          value={doc ? doc.app + "." + doc.name : ""}
          onChange={(e) => {
            setKey(e.target.value);
            setNotice("");
            setError("");
          }}
        >
          {docs.map((d) => (
            <option key={d.app + "." + d.name} value={d.app + "." + d.name}>
              {d.label} ({d.app}.{d.name})
            </option>
          ))}
        </select>
      </label>
      {!editable && (
        <Alert
          type="info"
          className="panel-alert"
          content="Quy trình tích hợp được xem ở chế độ chỉ đọc. Quản trị viên có thể chỉnh sửa quy trình của Custom DocType."
        />
      )}
      {(error || rolesError) && (
        <Alert
          type="error"
          className="panel-alert"
          content={error || rolesError}
        />
      )}
      {notice && (
        <Alert type="success" className="panel-alert" content={notice} />
      )}
      <div className="wb-workflow-overview">
        {workflow.states.map((s) => (
          <div className="wb-workflow-state" key={s.name}>
            <strong>{s.label}</strong>
            <code>{s.name}</code>
            <Tag
              color={
                s.doc_status === "submitted"
                  ? "green"
                  : s.doc_status === "cancelled"
                    ? "red"
                    : "orange"
              }
            >
              {s.doc_status}
            </Tag>
            {s.is_initial && <Tag>Bắt đầu</Tag>}
            {s.is_terminal && <Tag>Kết thúc</Tag>}
          </div>
        ))}
      </div>
      <fieldset className="form-fieldset" disabled={!editable || busy}>
        <legend>Trạng thái</legend>
        {workflow.states.map((state, index) => (
          <div className="wb-state-row" key={index}>
            <input
              className="control"
              aria-label={"Mã trạng thái " + (index + 1)}
              value={state.name}
              onChange={(e) => updateState(index, { name: e.target.value })}
            />
            <input
              className="control"
              aria-label={"Nhãn trạng thái " + (index + 1)}
              value={state.label}
              onChange={(e) => updateState(index, { label: e.target.value })}
            />
            <select
              className="control"
              aria-label={"Trạng thái chứng từ " + (index + 1)}
              value={state.doc_status}
              onChange={(e) =>
                updateState(index, {
                  doc_status: e.target.value as WorkflowStateSpec["doc_status"],
                })
              }
            >
              <option value="draft">Bản nháp</option>
              <option value="submitted">Đã duyệt</option>
              <option value="cancelled">Đã hủy</option>
            </select>
            <label>
              <input
                type="checkbox"
                checked={state.is_initial}
                onChange={(e) =>
                  updateState(index, { is_initial: e.target.checked })
                }
              />
              Bắt đầu
            </label>
            <label>
              <input
                type="checkbox"
                checked={state.is_terminal}
                onChange={(e) =>
                  updateState(index, { is_terminal: e.target.checked })
                }
              />
              Kết thúc
            </label>
            <Button
              size="mini"
              status="danger"
              onClick={() => deleteState(index)}
            >
              Xóa
            </Button>
          </div>
        ))}
        <Button
          size="small"
          onClick={() =>
            setWorkflow({
              ...workflow,
              states: [
                ...workflow.states,
                {
                  name: "state_" + crypto.randomUUID().slice(0, 8),
                  label: "Trạng thái mới",
                  doc_status: "draft",
                  is_initial: !workflow.states.length,
                  is_terminal: false,
                },
              ],
            })
          }
        >
          + Thêm trạng thái
        </Button>
      </fieldset>
      <fieldset className="form-fieldset" disabled={!editable || busy}>
        <legend>Chuyển bước</legend>
        {workflow.transitions.map((tr, index) => (
          <section className="wb-schema-field" key={index}>
            <div className="form-grid">
              <label>
                Mã thao tác
                <input
                  className="control"
                  aria-label={"Mã thao tác " + (index + 1)}
                  value={tr.action}
                  onChange={(e) =>
                    updateTransition(index, { action: e.target.value })
                  }
                />
              </label>
              <label>
                Nhãn thao tác
                <input
                  className="control"
                  value={tr.label}
                  onChange={(e) =>
                    updateTransition(index, { label: e.target.value })
                  }
                />
              </label>
              <label>
                Từ trạng thái
                <select
                  className="control"
                  aria-label={"Từ trạng thái " + (index + 1)}
                  value={tr.from_state}
                  onChange={(e) =>
                    updateTransition(index, { from_state: e.target.value })
                  }
                >
                  {workflow.states.map((s) => (
                    <option
                      key={s.name}
                      value={s.name}
                      disabled={s.is_terminal}
                    >
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Đến trạng thái
                <select
                  className="control"
                  aria-label={"Đến trạng thái " + (index + 1)}
                  value={tr.to_state}
                  onChange={(e) =>
                    updateTransition(index, { to_state: e.target.value })
                  }
                >
                  {workflow.states.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="wb-role-picker">
              {enabledRoles.map((role) => (
                <label key={role.name}>
                  <input
                    type="checkbox"
                    checked={tr.allowed_roles.includes(role.name)}
                    onChange={(e) =>
                      updateTransition(index, {
                        allowed_roles: e.target.checked
                          ? [...tr.allowed_roles, role.name]
                          : tr.allowed_roles.filter((r) => r !== role.name),
                      })
                    }
                  />
                  {role.label}
                </label>
              ))}
            </div>
            {tr.allowed_roles
              .filter(
                (name) => !enabledRoles.some((role) => role.name === name),
              )
              .map((name) => (
                <Tag key={name} color="orange">
                  {name} (không còn trong danh mục)
                </Tag>
              ))}
            <div className="panel-actions">
              {(
                [
                  "forbid_creator",
                  "enforce_required_role",
                  "require_comment",
                ] as const
              ).map((key, i) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={tr[key]}
                    onChange={(e) =>
                      updateTransition(index, { [key]: e.target.checked })
                    }
                  />
                  {
                    [
                      "Không tự duyệt",
                      "Theo cấp được định tuyến",
                      "Bắt buộc ghi chú",
                    ][i]
                  }
                </label>
              ))}
              <label>
                <input
                  type="checkbox"
                  checked={tr.after_actions?.includes("notify_creator") ?? false}
                  onChange={(event) =>
                    updateTransition(index, {
                      after_actions: event.target.checked ? ["notify_creator"] : [],
                    })
                  }
                />
                Thông báo trong ứng dụng cho người tạo
              </label>
            </div>
            {tr.after_actions === undefined && (
              <p>Bật tùy chọn này để chuyển cách gửi hiện tại sang thông báo trong ứng dụng.</p>
            )}
            <details>
              <summary>
                Điều kiện thực hiện ({tr.conditions?.length ?? 0})
              </summary>
              <ConditionEditor
                fields={doc?.fields ?? []}
                value={tr.conditions}
                disabled={!editable}
                onChange={(conditions) =>
                  updateTransition(index, { conditions })
                }
              />
            </details>
            <Button
              size="mini"
              status="danger"
              onClick={() =>
                setWorkflow({
                  ...workflow,
                  transitions: workflow.transitions.filter(
                    (_, i) => i !== index,
                  ),
                })
              }
            >
              Xóa chuyển bước
            </Button>
          </section>
        ))}
        <Button
          size="small"
          disabled={workflow.states.length < 2}
          onClick={() =>
            setWorkflow({
              ...workflow,
              transitions: [
                ...workflow.transitions,
                {
                  action: "action_" + crypto.randomUUID().slice(0, 8),
                  label: "Thao tác mới",
                  from_state:
                    workflow.states.find((s) => !s.is_terminal)?.name ?? "",
                  to_state: workflow.states[1]?.name ?? "",
                  allowed_roles: ["editor", "admin"],
                  forbid_creator: false,
                  enforce_required_role: false,
                  require_comment: false,
                  after_actions: [],
                },
              ],
            })
          }
        >
          + Thêm chuyển bước
        </Button>
      </fieldset>
      <fieldset className="form-fieldset" disabled={!editable || busy}>
        <legend>Định tuyến cấp phê duyệt</legend>
        <p className="field-hint">
          Xét theo thứ tự từ trên xuống. Dòng đầu khớp điều kiện quyết định vai
          trò được duyệt. Đặt dòng không điều kiện ở cuối để làm mặc định.
        </p>
        {routes.map((route, index) => (
          <section className="wb-schema-field" key={index}>
            <label>
              Vai trò cần duyệt
              <select
                className="control"
                value={route.required_role}
                onChange={(e) =>
                  setWorkflow({
                    ...workflow,
                    routing_rules: routes.map((r, i) =>
                      i === index ? { ...r, required_role: e.target.value } : r,
                    ),
                  })
                }
              >
                <option value="">Chọn vai trò</option>
                {enabledRoles.map((r) => (
                  <option key={r.name} value={r.name}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <ConditionEditor
              fields={doc?.fields ?? []}
              value={route.conditions}
              disabled={!editable}
              onChange={(conditions) =>
                setWorkflow({
                  ...workflow,
                  routing_rules: routes.map((r, i) =>
                    i === index ? { ...r, conditions } : r,
                  ),
                })
              }
            />
            <div className="panel-actions">
              <Button
                size="mini"
                disabled={!index}
                onClick={() => {
                  const next = [...routes];
                  [next[index - 1], next[index]] = [
                    next[index],
                    next[index - 1],
                  ];
                  setWorkflow({ ...workflow, routing_rules: next });
                }}
              >
                ↑
              </Button>
              <Button
                size="mini"
                disabled={index === routes.length - 1}
                onClick={() => {
                  const next = [...routes];
                  [next[index + 1], next[index]] = [
                    next[index],
                    next[index + 1],
                  ];
                  setWorkflow({ ...workflow, routing_rules: next });
                }}
              >
                ↓
              </Button>
              <Button
                size="mini"
                status="danger"
                onClick={() =>
                  setWorkflow({
                    ...workflow,
                    routing_rules: routes.filter((_, i) => i !== index),
                  })
                }
              >
                Xóa quy tắc
              </Button>
            </div>
          </section>
        ))}
        <Button
          size="small"
          onClick={() =>
            setWorkflow({
              ...workflow,
              routing_rule: undefined,
              routing_rules: [
                ...routes,
                { conditions: [], required_role: "approver" },
              ],
            })
          }
        >
          + Quy tắc định tuyến
        </Button>
        {!routes.length && (
          <details>
            <summary>Quy tắc ZEN đã cấu hình trên máy chủ</summary>
            <input
              className="control"
              aria-label="Quy tắc ZEN"
              value={workflow.routing_rule ?? ""}
              onChange={(e) =>
                setWorkflow({
                  ...workflow,
                  routing_rule: e.target.value || undefined,
                })
              }
            />
          </details>
        )}
      </fieldset>
    </section>
  );
}
