use super::DocumentService;
use crate::{
    auth::Principal,
    authz::Action,
    billing::{CheckoutInput, HostedSession},
    marketplace::{BillingEvent, Entitlement, MarketplaceInstall},
    EngineError, InstallAppInput, InstalledAppRecord, Result,
};
use serde_json::{json, Value};
use uuid::Uuid;
impl DocumentService {
    pub async fn marketplace_status(&self, actor: &Principal) -> Result<Value> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "apps",
            None,
            Action::ManageSchema,
        )?;
        Ok(
            json!({"installed":self.store.list_installed_apps(actor.tenant_id()).await?,
            "entitlements":self.store.marketplace_entitlements(actor.tenant_id()).await?,
            "billing_configured":self.billing.is_some()}),
        )
    }
    pub async fn install_marketplace_package(
        &self,
        actor: &Principal,
        input: MarketplaceInstall,
    ) -> Result<InstalledAppRecord> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "apps",
            None,
            Action::ManageSchema,
        )?;
        let package = self
            .marketplace
            .current(&input.app_id)
            .ok_or(EngineError::NotFound)?;
        if package.payload.app.version != input.version || package.digest != input.digest {
            return Err(EngineError::Conflict(
                "package version or digest changed; review again".into(),
            ));
        }
        self.install_or_upgrade_app(actor,InstallAppInput{app_id:input.app_id,enabled:Some(true),settings:json!({"marketplace_digest":input.digest,"accepted_capabilities":input.accept_capabilities})}).await
    }
    pub(super) async fn authorize_package_install(
        &self,
        actor: &Principal,
        app: &str,
        settings: &Value,
    ) -> Result<()> {
        let Some(package) = self.marketplace.current(app) else {
            return Ok(());
        };
        if self
            .store
            .list_installed_apps(actor.tenant_id())
            .await?
            .iter()
            .any(|entry| {
                entry.app_id == app
                    && entry
                        .installed_version
                        .parse::<u32>()
                        .is_ok_and(|version| version > package.payload.app.version)
            })
        {
            return Err(EngineError::Conflict(
                "installed package cannot be downgraded".into(),
            ));
        }
        if let Some(installed) = self
            .store
            .list_installed_apps(actor.tenant_id())
            .await?
            .into_iter()
            .find(|entry| entry.app_id == app)
        {
            if installed.installed_version == package.payload.app.version.to_string()
                && installed.settings["marketplace_digest"].as_str()
                    != Some(package.digest.as_str())
            {
                return Err(EngineError::Conflict(
                    "an installed package version is immutable; publish a higher compatible version"
                        .into(),
                ));
            }
            if installed.installed_version != package.payload.app.version.to_string()
                && !self.marketplace.packages.get(app).is_some_and(|versions| {
                    versions.iter().any(|previous| {
                        previous.payload.app.version.to_string() == installed.installed_version
                            && installed.settings["marketplace_digest"].as_str()
                                == Some(previous.digest.as_str())
                    })
                })
            {
                return Err(EngineError::Conflict(
                    "the installed release must be retained in the verified upgrade chain".into(),
                ));
            }
        }
        if settings["marketplace_digest"].as_str() != Some(package.digest.as_str()) {
            return Err(EngineError::Conflict(
                "review and accept the signed package before installation".into(),
            ));
        }
        let accepted = settings["accepted_capabilities"]
            .as_array()
            .ok_or_else(|| {
                EngineError::BadRequest("explicit package capability acceptance required".into())
            })?;
        if package
            .payload
            .capabilities
            .iter()
            .any(|cap| !accepted.iter().any(|v| v.as_str() == Some(cap)))
        {
            return Err(EngineError::Denied);
        }
        if package.payload.requires_subscription
            && !self
                .package_entitlement_active(actor.tenant_id(), app)
                .await?
        {
            return Err(EngineError::Denied);
        }
        for dependency in &package.payload.app.dependencies {
            if !self
                .application_is_enabled(actor.tenant_id(), dependency)
                .await?
            {
                return Err(EngineError::Conflict(format!(
                    "install dependency {dependency} first"
                )));
            }
        }
        Ok(())
    }
    pub(super) async fn package_entitlement_active(&self, tenant: Uuid, app: &str) -> Result<bool> {
        Ok(self
            .store
            .marketplace_entitlements(tenant)
            .await?
            .iter()
            .any(|row| row.app_id == app && row.active()))
    }
    pub async fn marketplace_checkout(
        &self,
        actor: &Principal,
        input: CheckoutInput,
    ) -> Result<HostedSession> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "apps",
            None,
            Action::ManageSchema,
        )?;
        let package = self
            .marketplace
            .current(&input.app_id)
            .ok_or(EngineError::NotFound)?;
        if !package.payload.requires_subscription {
            return Err(EngineError::BadRequest(
                "this package does not require checkout".into(),
            ));
        }
        self.billing
            .as_ref()
            .ok_or_else(|| EngineError::BadRequest("billing provider is not configured".into()))?
            .checkout(actor.tenant_id(), &input)
            .await
    }
    pub async fn marketplace_billing_portal(
        &self,
        actor: &Principal,
        app: &str,
    ) -> Result<HostedSession> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "apps",
            None,
            Action::ManageSchema,
        )?;
        let entitlement = self
            .store
            .marketplace_entitlements(actor.tenant_id())
            .await?
            .into_iter()
            .find(|row| row.app_id == app)
            .ok_or(EngineError::NotFound)?;
        self.billing
            .as_ref()
            .ok_or_else(|| EngineError::BadRequest("billing provider is not configured".into()))?
            .customer_portal(&entitlement.customer_id)
            .await
    }
    pub async fn apply_marketplace_event(&self, event: BillingEvent) -> Result<bool> {
        if !self
            .marketplace
            .current(&event.entitlement.app_id)
            .is_some_and(|package| package.payload.requires_subscription)
        {
            return Err(EngineError::BadRequest(
                "unrecognized subscription package".into(),
            ));
        }
        self.store.apply_marketplace_billing_event(event).await
    }
    pub async fn marketplace_entitlements(&self, actor: &Principal) -> Result<Vec<Entitlement>> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "apps",
            None,
            Action::ManageSchema,
        )?;
        self.store.marketplace_entitlements(actor.tenant_id()).await
    }
}
