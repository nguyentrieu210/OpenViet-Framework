use super::DocumentService;
use crate::auth::Principal;
use crate::data_operations::{
    CreateDataOperation, DataOperationKind, DataOperationStatus, StartDataOperation,
};
use crate::error::{EngineError, Result};
use crate::model::ReportQuery;
use serde_json::{json, Value};
use uuid::Uuid;

impl DocumentService {
    /// The caller supplies the currently resolved original job creator, never a worker's
    /// administrative principal. A queued operation is explicitly not a completed report.
    pub async fn run_scheduled_report(
        &self,
        actor: &Principal,
        query: ReportQuery,
        job_id: Uuid,
    ) -> Result<Value> {
        let actor = self.resolve_principal(actor.clone()).await?;
        match self.run_report(&actor, query.clone()).await {
            Ok(report) => Ok(json!({
                "app":report.app,"doctype":report.doctype,
                "total_records":report.total_records,"row_count":report.rows.len(),
                "chart_series":report.chart_series,"generated_at":report.generated_at,
                "complete":true,"status":"completed"
            })),
            Err(EngineError::BadRequest(message)) if message.starts_with("report exceeds ") => {
                let operation = self
                    .create_data_operation(
                        &actor,
                        CreateDataOperation {
                            kind: DataOperationKind::Report,
                            app: query.app.clone(),
                            doctype: query.doctype.clone(),
                            query: Some(query),
                            filename: None,
                            format: None,
                            file_size: None,
                            sheet: None,
                            idempotency_key: Some(format!("scheduled-report:{job_id}")),
                        },
                    )
                    .await?;
                let operation = if operation.status == DataOperationStatus::Ready {
                    // Another retry may have already started the same deterministic operation.
                    match self
                        .start_data_operation(&actor, operation.id, StartDataOperation::default())
                        .await
                    {
                        Ok(operation) => operation,
                        Err(EngineError::Conflict(_)) => {
                            self.read_data_operation(&actor, operation.id).await?
                        }
                        Err(error) => return Err(error),
                    }
                } else {
                    operation
                };
                // Even for a completed replay, ensure the artifact is still authorized now.
                if operation.status.complete() {
                    self.data_operation_artifact(&actor, operation.id, "result")
                        .await?;
                }
                Ok(json!({
                    "app":operation.app,"doctype":operation.doctype,
                    "operation_id":operation.id,"status":operation.status,
                    "complete":operation.status.complete(),
                    "total_records":operation.progress.total_rows,
                    "row_count":operation.progress.result_rows,
                    "result_endpoint":format!("/api/data-operations/{}/rows",operation.id),
                    "download_endpoint":format!("/api/data-operations/{}/download",operation.id),
                    "error":operation.error
                }))
            }
            Err(error) => Err(error),
        }
    }
}
