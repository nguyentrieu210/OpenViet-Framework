import type { ReportResult } from "../types";
import { useWorkbench } from '../WorkbenchContext';
import { formatMoney,moneyCurrency } from '../money';
import {metadataFieldName,type ReportAggregate} from '../dataQuery';
import { displayValue } from "../dataQuery";
export function ReportResultView({
  result,
  chart = "table",
  labels,aggregates=[],
}: {
  aggregates?:ReportAggregate[];
  result: ReportResult;
  chart?: string;
  labels?: ReadonlyMap<string,string>;
}) {
  const {metadata}=useWorkbench();
  const fields=metadata.getDocType(result.app,result.doctype)?.fields??[];
  const render=(column:string,value:unknown)=>{
    const metric=aggregates.find(a=>a.alias===column);
    const key=metadataFieldName(metric?.field??column);
    const field=fields.find(f=>f.name===key);
    const currency=field && metric?.op!=='count' && moneyCurrency(field);
    return currency && value!=null ? formatMoney(String(value),currency):displayValue(value);
  };
  const finite = result.chart_series
    .map((p) => Number(p.value))
    .filter(Number.isFinite);
  const max = Math.max(0, ...finite.map(Math.abs));
  return (
    <div className="wb-report-result">
      <div className="mono-muted">
        Nguồn: {result.total_records} bản ghi · Kết quả:{" "}
        {result.total_rows ?? result.rows.length} dòng ·{" "}
        {new Date(result.generated_at).toLocaleString("vi-VN")}
      </div>
      {chart !== "table" && result.chart_series.length > 0 && (
        <p className="field-hint">
          Biểu đồ hiển thị chỉ tiêu tổng hợp đầu tiên; bảng giữ đầy đủ các chỉ
          tiêu.
        </p>
      )}
      {chart === "kpi" && (
        <div className="wb-kpi-grid">
          {result.chart_series.map((point, i) => (
            <div className="wb-kpi-card" key={i}>
              <span>{point.label}</span>
              <strong>{render(aggregates[0]?.alias??'',point.value)}</strong>
              <small>{point.count} bản ghi</small>
            </div>
          ))}
        </div>
      )}
      {chart === "bar" && (
        <div className="wb-report-bars">
          {result.chart_series.map((point, i) => {
            const numeric = Number(point.value);
            const width =
              Number.isFinite(numeric) && max > 0
                ? Math.min(50, (Math.abs(numeric) / max) * 50)
                : 0;
            return (
              <div className="wb-report-bar-row" key={i}>
                <div>
                  <strong>{point.label}</strong>
                  <code>{render(aggregates[0]?.alias??'',point.value)}</code>
                </div>
                <div className="wb-report-bar-track">
                  <span
                    className={numeric < 0 ? "is-negative" : ""}
                    style={{
                      width: width + "%",
                      left: numeric < 0 ? 50 - width + "%" : "50%",
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="schema-table-wrap">
        <table className="schema-table">
          <thead>
            <tr>
              {result.columns.map((column) => (
                <th key={column}>{labels?.get(column)??column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!result.rows.length ? (
              <tr>
                <td
                  colSpan={Math.max(1, result.columns.length)}
                  className="table-empty-cell"
                >
                  Không có dữ liệu phù hợp.
                </td>
              </tr>
            ) : (
              result.rows.map((row, i) => (
                <tr key={i}>
                  {result.columns.map((column) => (
                    <td key={column}>{render(column,row[column])}</td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
