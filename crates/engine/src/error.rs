use ovf_core::ValidationError;

pub type Result<T> = std::result::Result<T, EngineError>;

#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    #[error("unauthorized: {0}")]
    Unauthorized(String),
    #[error("identity verified; workspace access is pending")]
    IdentityAccessPending,
    #[error("access denied")]
    Denied,
    #[error("doctype not found: {app}.{doctype}")]
    DocTypeNotFound { app: String, doctype: String },
    #[error("document not found")]
    NotFound,
    #[error("validation failed")]
    Validation(Vec<ValidationError>),
    #[error("conflict: {0}")]
    Conflict(String),
    #[error("bad request: {0}")]
    BadRequest(String),
    #[error("internal error: {0}")]
    Internal(String),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
    #[error(transparent)]
    Migration(#[from] sqlx::migrate::MigrateError),
}
