import type { SavedReport } from "./types";
import type { DataFilter, ReportAggregate } from "./dataQuery";
export interface ReportQuery {
  app: string;
  doctype: string;
  columns: string[];
  q: string;
  filters: DataFilter[];
  group_by: string | null;
  aggregates: ReportAggregate[];
  status_filter: string | null;
  sort_by: string;
  sort_dir: "asc" | "desc";
  limit: number;
  offset: number;
}
export function savedReportQuery(report: SavedReport): ReportQuery {
  const options = report.query_options ?? {};
  const aggregates =
    options.aggregates ??
    (report.aggregate_op
      ? [
          {
            field: report.aggregate_field,
            op: report.aggregate_op as ReportAggregate["op"],
          },
        ]
      : []);
  return {
    app: report.app,
    doctype: report.doctype,
    columns: report.columns ?? [],
    q: options.q ?? "",
    filters: options.filters ?? [],
    group_by: report.group_by ?? null,
    aggregates,
    status_filter: report.status_filter ?? null,
    sort_by: options.sort_by ?? "updated_at",
    sort_dir: options.sort_dir ?? "desc",
    limit: 50,
    offset: 0,
  };
}
