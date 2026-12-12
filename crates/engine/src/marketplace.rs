//! Signed, operator-provisioned metadata/WASM distribution and commerce state.
use crate::{blob::sha256_hex, EngineError, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{DateTime, Utc};
use ovf_core::AppManifest;
use rsa::{pkcs8::DecodePublicKey, traits::PublicKeyParts, Pkcs1v15Sign, RsaPublicKey};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};
use uuid::Uuid;

const MAX_PACKAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_CATALOG_BYTES: usize = 64 * 1024 * 1024;
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SignedPackage {
    pub publisher_id: String,
    /// Signature covers these exact decoded UTF-8 bytes, not reconstructed JSON.
    pub payload_base64: String,
    pub signature_base64: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PackagePlugin {
    pub manifest: Value,
    pub wasm_base64: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PackagePayload {
    pub publisher_id: String,
    pub format_version: u32,
    pub app: AppManifest,
    pub license: String,
    #[serde(default)]
    pub homepage: String,
    pub capabilities: Vec<String>,
    #[serde(default)]
    pub plugins: Vec<PackagePlugin>,
    #[serde(default)]
    pub previous_digest: Option<String>,
    #[serde(default)]
    pub requires_subscription: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TrustedPublisher {
    pub id: String,
    pub public_key_pem: String,
    pub capabilities: Vec<String>,
}
#[derive(Debug, Clone)]
pub struct VerifiedPackage {
    pub publisher_id: String,
    pub digest: String,
    pub payload: PackagePayload,
    pub envelope: Vec<u8>,
}

#[derive(Debug, Clone)]
pub struct MarketplaceWritePin {
    pub version: u32,
    pub digest: String,
    pub requires_subscription: bool,
}

impl MarketplaceWritePin {
    pub(crate) fn matches(&self, version: &str, enabled: bool, settings: &Value) -> bool {
        enabled
            && version == self.version.to_string()
            && settings["marketplace_digest"].as_str() == Some(self.digest.as_str())
    }
}

impl VerifiedPackage {
    pub fn write_pin(&self) -> MarketplaceWritePin {
        MarketplaceWritePin {
            version: self.payload.app.version,
            digest: self.digest.clone(),
            requires_subscription: self.payload.requires_subscription,
        }
    }
}
#[derive(Debug, Clone, Default)]
pub struct MarketplaceCatalog {
    pub packages: BTreeMap<String, Vec<VerifiedPackage>>,
}
#[derive(Debug, Clone, Serialize)]
pub struct CatalogItem {
    pub app_id: String,
    pub title: String,
    pub description: Option<String>,
    pub version: u32,
    pub publisher_id: String,
    pub digest: String,
    pub license: String,
    pub homepage: String,
    pub capabilities: Vec<String>,
    pub dependencies: Vec<String>,
    pub doctype_count: usize,
    pub requires_subscription: bool,
    pub versions: Vec<u32>,
}
fn bad(message: impl Into<String>) -> EngineError {
    EngineError::BadRequest(message.into())
}
pub fn verify_package(envelope: &[u8], publishers: &[TrustedPublisher]) -> Result<VerifiedPackage> {
    if envelope.len() > MAX_PACKAGE_BYTES {
        return Err(bad("package exceeds 8 MiB"));
    }
    let signed: SignedPackage = serde_json::from_slice(envelope).map_err(|e| bad(e.to_string()))?;
    let publisher = publishers
        .iter()
        .find(|p| p.id == signed.publisher_id)
        .ok_or_else(|| bad("publisher is not trusted by the operator"))?;
    let key = RsaPublicKey::from_public_key_pem(&publisher.public_key_pem)
        .map_err(|_| bad("invalid publisher RSA public key"))?;
    if key.n().bits() < 2048 {
        return Err(bad("publisher RSA key must be at least 2048 bits"));
    }
    let bytes = STANDARD
        .decode(&signed.payload_base64)
        .map_err(|_| bad("invalid package payload encoding"))?;
    let signature = STANDARD
        .decode(&signed.signature_base64)
        .map_err(|_| bad("invalid package signature encoding"))?;
    key.verify(
        Pkcs1v15Sign::new::<Sha256>(),
        &Sha256::digest(&bytes),
        &signature,
    )
    .map_err(|_| bad("package signature verification failed"))?;
    let payload: PackagePayload = serde_json::from_slice(&bytes).map_err(|e| bad(e.to_string()))?;
    if payload.publisher_id != signed.publisher_id
        || payload.format_version != 1
        || payload.app.version == 0
        || payload.license.trim().is_empty()
        || payload.license.len() > 100
        || (!payload.homepage.is_empty() && !crate::website::safe_public_url(&payload.homepage))
    {
        return Err(bad("invalid package metadata"));
    }
    let allowed = ["metadata", "read_input", "emit_log", "validate_hook"];
    let capabilities: BTreeSet<_> = payload.capabilities.iter().map(String::as_str).collect();
    if capabilities.len() != payload.capabilities.len()
        || !capabilities.contains("metadata")
        || capabilities.iter().any(|c| {
            !allowed.contains(c) || !publisher.capabilities.iter().any(|p| p.as_str() == *c)
        })
        || payload.plugins.len() > 20
    {
        return Err(bad(
            "package requests unknown, duplicate or untrusted capabilities",
        ));
    }
    for plugin in &payload.plugins {
        let requested = plugin.manifest["capabilities"]
            .as_array()
            .ok_or_else(|| bad("plugin capability manifest required"))?;
        if requested
            .iter()
            .any(|c| !c.as_str().is_some_and(|c| capabilities.contains(c)))
        {
            return Err(bad("plugin exceeds signed package capabilities"));
        }
        for binding in plugin.manifest["document_hooks"]
            .as_array()
            .into_iter()
            .flatten()
        {
            let app = binding["app"].as_str().unwrap_or("");
            let doctype = binding["doctype"].as_str().unwrap_or("");
            if app != payload.app.id || !payload.app.doctypes.iter().any(|doc| doc.name == doctype)
            {
                return Err(bad(
                    "package hooks may only target their own declared DocTypes",
                ));
            }
        }
        let wasm = STANDARD
            .decode(&plugin.wasm_base64)
            .map_err(|_| bad("invalid WASM encoding"))?;
        if wasm.len() > 4 * 1024 * 1024 || !wasm.starts_with(b"\0asm") {
            return Err(bad("package plugin must contain bounded binary WASM"));
        }
    }
    Ok(VerifiedPackage {
        publisher_id: publisher.id.clone(),
        digest: sha256_hex(&bytes),
        payload,
        envelope: envelope.to_vec(),
    })
}
fn compatible(old: &AppManifest, new: &AppManifest) -> Result<()> {
    if new.version <= old.version
        || old
            .dependencies
            .iter()
            .any(|d| !new.dependencies.contains(d))
    {
        return Err(bad("package version/dependencies cannot roll back"));
    }
    for previous in &old.doctypes {
        let next = new
            .doctypes
            .iter()
            .find(|doc| doc.name == previous.name)
            .ok_or_else(|| bad("upgrade cannot remove existing DocTypes"))?;
        if next.version < previous.version
            || (next != previous && next.version == previous.version)
            || next.is_child != previous.is_child
            || next.is_submittable != previous.is_submittable
            || next.is_single != previous.is_single
            || next.unique_together != previous.unique_together
            || next.formulas != previous.formulas
            || next.business_rules != previous.business_rules
            || next.naming_series != previous.naming_series
            || next.workflow != previous.workflow
        {
            return Err(bad("upgrade requires compatible versioned DocTypes and unchanged existing workflow contracts"));
        }
        for field in &previous.fields {
            let fresh = next
                .fields
                .iter()
                .find(|f| f.name == field.name)
                .ok_or_else(|| bad("upgrade cannot remove existing fields"))?;
            if field.field_type != fresh.field_type
                || field.target_doctype != fresh.target_doctype
                || field.child_doctype != fresh.child_doctype
                || field.scale != fresh.scale
                || field.unique != fresh.unique
                || field
                    .options
                    .iter()
                    .any(|option| !fresh.options.contains(option))
                || (!field.required && fresh.required && fresh.default.is_none())
            {
                return Err(bad("upgrade would break stored field values"));
            }
        }
        if next.fields.iter().any(|field| {
            !previous.fields.iter().any(|old| old.name == field.name)
                && field.required
                && field.default.is_none()
        }) {
            return Err(bad("new required package fields need defaults"));
        }
    }
    Ok(())
}
impl MarketplaceCatalog {
    pub fn from_packages(mut packages: Vec<VerifiedPackage>) -> Result<Self> {
        packages.sort_by(|a, b| {
            a.payload
                .app
                .id
                .cmp(&b.payload.app.id)
                .then(a.payload.app.version.cmp(&b.payload.app.version))
        });
        let mut catalog = Self::default();
        for package in packages {
            let versions = catalog
                .packages
                .entry(package.payload.app.id.clone())
                .or_default();
            if let Some(previous) = versions.last() {
                if previous.publisher_id != package.publisher_id {
                    return Err(bad("publisher identity cannot change during an upgrade"));
                }
                if package.payload.previous_digest.as_deref() != Some(previous.digest.as_str()) {
                    return Err(bad(
                        "upgrade signature chain does not reference the preceding package",
                    ));
                }
                compatible(&previous.payload.app, &package.payload.app)?;
            } else if package.payload.previous_digest.is_some() {
                return Err(bad(
                    "preceding package is required for compatibility verification",
                ));
            }
            versions.push(package);
        }
        Ok(catalog)
    }
    pub fn load(directory: &Path, publishers: &[TrustedPublisher]) -> Result<Self> {
        let entries = std::fs::read_dir(directory).map_err(|e| bad(e.to_string()))?;
        let mut packages = Vec::new();
        let mut total = 0;
        for entry in entries {
            let path = entry.map_err(|e| bad(e.to_string()))?.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let metadata = std::fs::symlink_metadata(&path).map_err(|e| bad(e.to_string()))?;
            if !metadata.is_file() || metadata.len() > MAX_PACKAGE_BYTES as u64 {
                return Err(bad("package must be a regular bounded JSON file"));
            }
            let bytes = std::fs::read(path).map_err(|e| bad(e.to_string()))?;
            total += bytes.len();
            if total > MAX_CATALOG_BYTES || packages.len() >= 100 {
                return Err(bad("marketplace catalog exceeds resource bounds"));
            }
            packages.push(verify_package(&bytes, publishers)?);
        }
        Self::from_packages(packages)
    }
    pub fn current(&self, app: &str) -> Option<&VerifiedPackage> {
        self.packages.get(app).and_then(|v| v.last())
    }

    /// Only one DocType and dependency graph is currently registered in each server process.
    /// A retained release can share that graph while its own signed hooks remain distinct.
    pub fn shares_runtime_schema(&self, package: &VerifiedPackage) -> bool {
        self.current(&package.payload.app.id)
            .is_some_and(|current| {
                package.payload.app.doctypes == current.payload.app.doctypes
                    && package.payload.app.dependencies == current.payload.app.dependencies
                    && package.payload.requires_subscription
                        == current.payload.requires_subscription
            })
    }
    pub fn listing(&self) -> Vec<CatalogItem> {
        self.packages
            .values()
            .filter_map(|versions| {
                versions.last().map(|package| CatalogItem {
                    app_id: package.payload.app.id.clone(),
                    title: package.payload.app.label.clone(),
                    description: package.payload.app.description.clone(),
                    version: package.payload.app.version,
                    publisher_id: package.publisher_id.clone(),
                    digest: package.digest.clone(),
                    license: package.payload.license.clone(),
                    homepage: package.payload.homepage.clone(),
                    capabilities: package.payload.capabilities.clone(),
                    dependencies: package.payload.app.dependencies.clone(),
                    doctype_count: package.payload.app.doctypes.len(),
                    requires_subscription: package.payload.requires_subscription,
                    versions: versions.iter().map(|p| p.payload.app.version).collect(),
                })
            })
            .collect()
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MarketplaceInstall {
    pub app_id: String,
    pub version: u32,
    pub digest: String,
    pub accept_capabilities: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MarketplaceInstallPreview {
    pub app_id: String,
    pub installed_version: Option<String>,
    pub installed_digest: Option<String>,
    pub target_version: u32,
    pub target_digest: String,
    pub verified_chain: Vec<u32>,
    pub missing_capabilities: Vec<String>,
    pub entitlement_required: bool,
    pub entitlement_active: bool,
    pub dependencies: Vec<MarketplaceDependencyCheck>,
    pub blockers: Vec<MarketplaceInstallBlocker>,
    pub ready: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MarketplaceInstallBlocker {
    RuntimeUnavailable,
    Downgrade,
    InstalledReleaseUnverified,
    MissingCapabilities,
    EntitlementRequired,
    DependencyUnavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MarketplaceDependencyCheck {
    pub app_id: String,
    pub installed_version: Option<String>,
    pub installed_digest: Option<String>,
    pub runtime_version: Option<u32>,
    pub runtime_digest: Option<String>,
    pub state: MarketplaceDependencyState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MarketplaceDependencyState {
    Ready,
    Unavailable,
    NotInstalled,
    Disabled,
    ReleaseMismatch,
    ConsentRequired,
    EntitlementRequired,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entitlement {
    pub tenant_id: Uuid,
    pub app_id: String,
    pub subscription_id: String,
    pub customer_id: String,
    pub subscription_created: i64,
    pub status: String,
    pub expires_at: DateTime<Utc>,
    pub event_created: i64,
    pub event_id: String,
}
impl Entitlement {
    pub fn active(&self) -> bool {
        matches!(self.status.as_str(), "active" | "trialing") && self.expires_at > Utc::now()
    }
    pub fn accepts(&self, next: &Self) -> bool {
        if next.subscription_id != self.subscription_id {
            return next.subscription_created > self.subscription_created
                && matches!(next.status.as_str(), "active" | "trialing");
        }
        if self.status == "canceled" && next.status != "canceled" {
            return false;
        }
        next.event_created > self.event_created
            || (next.event_created == self.event_created
                && !matches!(next.status.as_str(), "active" | "trialing")
                && matches!(self.status.as_str(), "active" | "trialing"))
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BillingEvent {
    pub event_id: String,
    pub payload_sha256: String,
    pub entitlement: Entitlement,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RolloutRequest {
    pub app_id: String,
    /// Require a forward-signed copy of this previously verified payload.
    pub recover_from_digest: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RolloutPlan {
    pub tenant_id: Uuid,
    pub request: RolloutRequest,
    pub publisher_id: String,
    pub release: MarketplaceInstallPreview,
    pub required_capabilities: Vec<String>,
    pub installation_revisions: BTreeMap<String, Option<DateTime<Utc>>>,
    pub schema_changes: u32,
    pub patches: u32,
    pub fixtures: u32,
    pub affected_documents: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ApplyRollout {
    pub plan: RolloutPlan,
    pub accept_capabilities: Vec<String>,
}

impl MarketplaceCatalog {
    /// Recovery cannot bypass anti-downgrade. The entire typed payload must match,
    /// including the plugin manifests, WASM bytes, subscription and capabilities.
    pub(crate) fn check_recovery(
        &self,
        source: &VerifiedPackage,
        target: &VerifiedPackage,
        digest: &str,
    ) -> Result<()> {
        let known = self.packages.get(&source.payload.app.id)
            .and_then(|versions| versions.iter().find(|release| {
                release.digest == digest && release.payload.app.version < source.payload.app.version
            }))
            .ok_or_else(|| bad("recovery requires an earlier verified digest for this app"))?;
        let mut expected = known.payload.clone();
        expected.app.version = target.payload.app.version;
        expected.previous_digest.clone_from(&target.payload.previous_digest);
        if serde_json::to_value(expected).map_err(|e| bad(e.to_string()))?
            != serde_json::to_value(&target.payload).map_err(|e| bad(e.to_string()))?
        {
            return Err(bad("signed recovery payload differs from the requested release"));
        }
        Ok(())
    }
}
