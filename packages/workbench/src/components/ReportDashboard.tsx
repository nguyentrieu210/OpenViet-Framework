import {useDocumentFetch} from '../WorkbenchContext';
import { principalHasRole } from "../roles";
import { useEffect, useState } from "react";
import { Alert, Button, Spin } from "@arco-design/web-react";
import type { ReportResult, SavedReport } from "../types";
import { useWorkbench } from "../WorkbenchContext";
import { responseJson } from "../dataQuery";
import { savedReportQuery } from "../reports";
import { ReportResultView } from "./ReportResultView";
// Keep shared dashboards bounded even when several panels are mounted.
let activeQueries = 0;
const pendingQueries: Array<{ signal: AbortSignal; start: () => void }> = [];
function runDashboardQuery<T>(
  signal: AbortSignal,
  task: () => Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const entry = {
      signal,
      start: () => {
        signal.removeEventListener("abort", cancel);
        activeQueries++;
        void task()
          .then(resolve, reject)
          .finally(() => {
            activeQueries--;
            pump();
          });
      },
    };
    const cancel = () => {
      const index = pendingQueries.indexOf(entry);
      if (index >= 0) pendingQueries.splice(index, 1);
      reject(new DOMException("Aborted", "AbortError"));
    };
    if (signal.aborted) {
      cancel();
      return;
    }
    signal.addEventListener("abort", cancel, { once: true });
    pendingQueries.push(entry);
    pump();
  });
}
function pump() {
  while (activeQueries < 2 && pendingQueries.length) {
    const next = pendingQueries.shift()!;
    if (!next.signal.aborted) next.start();
  }
}
function readPersonalWidgets(key: string): Widget[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(raw)
      ? raw
          .filter(
            (w) =>
              w && typeof w.id === "string" && typeof w.report_id === "string",
          )
          .slice(0, 24)
      : [];
  } catch {
    return [];
  }
}
interface Widget {
  id: string;
  report_id: string;
  width: "half" | "full";
  title?: string;
}
interface TeamDashboard {
  key: string;
  version: number;
  payload: { title: string; widgets: Omit<Widget, "id">[] };
}
function WidgetView({
  report,
  refresh,
}: {
  report: SavedReport;
  refresh: number;
}) {
  const documentFetch = useDocumentFetch();
  const { authToken } = useWorkbench();
  const [result, setResult] = useState<ReportResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void runDashboardQuery(controller.signal, () =>
      documentFetch("/api/reports/run", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + authToken,
          "Content-Type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          ...savedReportQuery(report),
          limit: 20,
          offset: 0,
        }),
      }).then((res) => responseJson<ReportResult>(res)),
    )
      .then((value) => {
        if (!controller.signal.aborted) setResult(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [report, authToken, refresh]);
  return (
    <>
      {loading && <Spin />}
      {error && <Alert type="error" content={error} />}
      {result && !loading && (
        <>
          <ReportResultView result={result} chart={report.chart_type} aggregates={savedReportQuery(report).aggregates} />
          {result.has_more && (
            <p className="field-hint">
              Đang hiển thị 20 dòng đầu. Mở báo cáo để xem các trang tiếp hoặc
              xuất toàn bộ.
            </p>
          )}
        </>
      )}
    </>
  );
}
export function ReportDashboard({
  reports,
  onOpen,
}: {
  reports: SavedReport[];
  onOpen: (report: SavedReport) => void;
}) {
  const documentFetch = useDocumentFetch();
  const { principal, authToken,documentScope } = useWorkbench();
  const key =
    "ovf:dashboard:v1:" + (documentScope ? encodeURIComponent(documentScope)+":" : "") + principal?.tenant_id + ":" + principal?.user_id;
  const [widgets, setWidgets] = useState<Widget[]>(() =>
    readPersonalWidgets(key),
  );
  const [loadedKey, setLoadedKey] = useState(key);
  const [choice, setChoice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState("");
  const [teams, setTeams] = useState<TeamDashboard[]>([]);
  const [teamKey, setTeamKey] = useState("");
  const [title, setTitle] = useState("");
  const [saveKey, setSaveKey] = useState("");
  const [saving, setSaving] = useState(false);
  const admin = principalHasRole(principal, "admin");
  useEffect(() => {
    const controller = new AbortController();
    void documentFetch("/api/member-content/dashboard", {
      headers: { Authorization: "Bearer " + authToken },
      signal: controller.signal,
    })
      .then((res) => responseJson<TeamDashboard[]>(res))
      .then(setTeams)
      .catch((e) => {
        if (!controller.signal.aborted) setNotice(String(e));
      });
    return () => controller.abort();
  }, [authToken]);
  function loadTeam(selected: string) {
    setTeamKey(selected);
    if (!selected) {
      setWidgets(readPersonalWidgets(key));
      setTitle("");
      setSaveKey("");
      return;
    }
    const team = teams.find((t) => t.key === selected);
    if (!team) return;
    setTitle(team.payload.title);
    setSaveKey(selected);
    setWidgets(
      team.payload.widgets
        .slice(0, 24)
        .map((w) => ({ ...w, id: crypto.randomUUID() })),
    );
  }
  async function saveTeam() {
    if (!admin) return;
    const key = saveKey.trim();
    if (!/^[a-z0-9_-]{1,80}$/.test(key) || !title.trim()) {
      setNotice(
        "Nhập tên và mã dashboard hợp lệ (chữ thường, số, gạch ngang/gạch dưới).",
      );
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        widgets: widgets.map(({ id: _id, ...rest }) => rest),
      };
      const prior = teams.find((t) => t.key === key);
      const saved = await responseJson<TeamDashboard>(
        await documentFetch("/api/site-content/dashboard/" + key, {
          method: "PUT",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            expected_version: prior?.version ?? null,
            payload,
            publish: true,
          }),
        }),
      );
      setTeams((prev) => [
        ...prev.filter((t) => t.key !== key),
        { ...saved, key, payload },
      ]);
      setTeamKey(key);
      setNotice("Đã lưu dashboard dùng chung.");
    } catch (e) {
      setNotice(String(e));
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    if (loadedKey !== key) {
      setWidgets(readPersonalWidgets(key));
      setLoadedKey(key);
      setTeamKey("");
    }
  }, [key, loadedKey]);
  useEffect(() => {
    if (loadedKey !== key || teamKey) return;
    try {
      localStorage.setItem(key, JSON.stringify(widgets));
    } catch {
      setNotice("Trình duyệt không cho lưu bố cục.");
    }
  }, [key, loadedKey, teamKey, widgets]);
  function move(index: number, direction: number) {
    const to = index + direction;
    if (to < 0 || to >= widgets.length) return;
    const next = [...widgets];
    [next[index], next[to]] = [next[to], next[index]];
    setWidgets(next);
  }
  return (
    <div className="wb-dashboard">
      <div className="panel-title-row">
        <div>
          <h2 className="panel-h2">
            {teamKey ? "Dashboard doanh nghiệp" : "Dashboard cá nhân"}
          </h2>
          <p className="field-hint">
            Bố cục cá nhân lưu trên trình duyệt; bố cục doanh nghiệp dùng chung.
            Mỗi thẻ truy vấn bằng quyền hiện tại của bạn.
          </p>
        </div>
        <Button size="small" onClick={() => setRefresh(refresh + 1)}>
          Làm mới dashboard
        </Button>
      </div>
      {notice && <Alert type="warning" content={notice} />}
      <div className="panel-actions">
        <label>
          Dashboard doanh nghiệp{" "}
          <select
            className="control control-inline"
            value={teamKey}
            onChange={(e) => loadTeam(e.target.value)}
          >
            <option value="">Bố cục cá nhân</option>
            {teams.map((team) => (
              <option key={team.key} value={team.key}>
                {team.payload.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      {admin && (
        <details>
          <summary>Lưu bố cục cho doanh nghiệp</summary>
          <div className="panel-actions">
            <input
              className="control"
              aria-label="Tên dashboard"
              placeholder="Tên dashboard"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <input
              className="control"
              aria-label="Mã dashboard"
              placeholder="Mã dashboard"
              value={saveKey}
              onChange={(e) => setSaveKey(e.target.value)}
            />
            <Button
              size="small"
              disabled={!widgets.length}
              loading={saving}
              onClick={() => void saveTeam()}
            >
              Lưu / xuất bản dashboard
            </Button>
          </div>
        </details>
      )}
      <div className="panel-actions">
        <select
          className="control control-inline"
          aria-label="Báo cáo thêm vào dashboard"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="">Chọn báo cáo đã lưu</option>
          {reports.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
        <Button
          size="small"
          disabled={!choice || widgets.length >= 24}
          onClick={() => {
            setWidgets([
              ...widgets,
              { id: crypto.randomUUID(), report_id: choice, width: "half" },
            ]);
            setChoice("");
          }}
        >
          + Thêm thẻ
        </Button>
      </div>
      {!widgets.length && (
        <p>Lưu báo cáo rồi thêm các chỉ tiêu cần theo dõi vào dashboard.</p>
      )}
      <div className="wb-dashboard-grid">
        {widgets.map((widget, index) => {
          const report = reports.find((r) => r.id === widget.report_id);
          return (
            <section
              className={
                "wb-dashboard-widget " +
                (widget.width === "full" ? "is-full" : "")
              }
              key={widget.id}
            >
              <div className="wb-widget-header">
                <strong>
                  {widget.title ||
                    report?.label ||
                    "Báo cáo không còn khả dụng"}
                </strong>
                <div className="panel-actions">
                  <Button
                    size="mini"
                    disabled={!index}
                    aria-label="Đưa thẻ lên"
                    onClick={() => move(index, -1)}
                  >
                    ↑
                  </Button>
                  <Button
                    size="mini"
                    disabled={index === widgets.length - 1}
                    aria-label="Đưa thẻ xuống"
                    onClick={() => move(index, 1)}
                  >
                    ↓
                  </Button>
                  <Button
                    size="mini"
                    onClick={() =>
                      setWidgets(
                        widgets.map((w) =>
                          w.id === widget.id
                            ? {
                                ...w,
                                width: w.width === "half" ? "full" : "half",
                              }
                            : w,
                        ),
                      )
                    }
                  >
                    {widget.width === "half" ? "Toàn hàng" : "Nửa hàng"}
                  </Button>
                  <Button
                    size="mini"
                    onClick={() =>
                      setWidgets(widgets.filter((w) => w.id !== widget.id))
                    }
                  >
                    Bỏ thẻ
                  </Button>
                </div>
              </div>
              {report ? (
                <>
                  <Button size="mini" onClick={() => onOpen(report)}>
                    Mở báo cáo
                  </Button>
                  <WidgetView report={report} refresh={refresh} />
                </>
              ) : (
                <Alert
                  type="warning"
                  content="Báo cáo đã bị xóa hoặc bạn không còn quyền xem."
                />
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
