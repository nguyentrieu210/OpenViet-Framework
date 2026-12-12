mod ovf_cli_app;

use ovf_engine::{
    Hs256JwtVerifier, PgDocumentStore, Principal, Role, DEFAULT_AUDIENCE, DEFAULT_ISSUER,
};
use std::env;
use uuid::Uuid;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("app") => ovf_cli_app::run(&args[1..]).await?,
        Some("migrate") => {
            let db_url = env::var("DATABASE_URL")
                .map_err(|_| "DATABASE_URL must be set to a non-superuser NOBYPASSRLS role")?;
            let store = PgDocumentStore::connect(&db_url).await?;
            store.migrate().await?;
            println!("ovf-engine PostgreSQL migrations applied successfully.");
        }
        Some("mint-token") => {
            if args.len() < 4 {
                eprintln!(
                    "Usage: ovf-cli mint-token <tenant_uuid> <user_id> <roles_csv> [ttl_secs]"
                );
                std::process::exit(2);
            }
            let secret = env::var("OVF_AUTH_SECRET")
                .map_err(|_| "OVF_AUTH_SECRET (>= 32 bytes) must be set in environment")?;
            let issuer = env::var("OVF_AUTH_ISSUER").unwrap_or_else(|_| DEFAULT_ISSUER.into());
            let audience =
                env::var("OVF_AUTH_AUDIENCE").unwrap_or_else(|_| DEFAULT_AUDIENCE.into());
            let tenant_id = Uuid::parse_str(&args[1])?;
            let user_id = args[2].clone();
            let mut roles = Vec::new();
            for raw in args[3].split(',') {
                let role = Role::parse(raw).ok_or_else(|| {
                    format!("unknown role: {raw} (expected viewer,editor,approver,admin)")
                })?;
                roles.push(role);
            }
            let ttl_secs: i64 = args.get(4).map(|s| s.parse()).transpose()?.unwrap_or(3600);
            let verifier = Hs256JwtVerifier::new(secret.into_bytes(), issuer, audience)?;
            let principal = Principal::from_verified(tenant_id, user_id, roles)?;
            let token = verifier.issue_token(&principal, ttl_secs)?;
            println!("{token}");
        }
        _ => {
            eprintln!("Usage:");
            eprintln!("  ovf-cli migrate");
            eprintln!("{}", ovf_cli_app::USAGE);
            eprintln!("  ovf-cli mint-token <tenant_uuid> <user_id> <roles_csv> [ttl_secs]");
            std::process::exit(2);
        }
    }
    Ok(())
}
