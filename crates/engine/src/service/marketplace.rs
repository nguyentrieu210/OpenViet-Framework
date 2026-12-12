use super::DocumentService;
use crate::{
    auth::Principal,
    authz::Action,
    billing::{CheckoutInput, HostedSession},
    marketplace::{
        BillingEvent, Entitlement, MarketplaceDependencyCheck, MarketplaceDependencyState,
        MarketplaceInstall, MarketplaceInstallBlocker, MarketplaceInstallPreview, VerifiedPackage,
    },
    EngineError, InstallAppInput, InstalledAppRecord, Result,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use uuid::Uuid;

fn digest(entry: &InstalledAppRecord) -> Option<&str> {
    entry.settings["marketplace_digest"].as_str()
}

fn same_release(entry: &InstalledAppRecord, package: &VerifiedPackage) -> bool {
    entry.installed_version == package.payload.app.version.to_string()
        && digest(entry) == Some(package.digest.as_str())
}

impl DocumentService {
    fn installed_release(
        &self,
        app: &str,
        entry: Option<&InstalledAppRecord>,
        entitled: bool,
    ) -> std::result::Result<&VerifiedPackage, MarketplaceDependencyState> {
        use MarketplaceDependencyState as State;

        let latest = self.marketplace.current(app).ok_or(State::Unavailable)?;
        if self.registry.application(app) != Some(&latest.payload.app) {
            return Err(State::Unavailable);
        }
        let entry = entry.ok_or(State::NotInstalled)?;
        if !entry.enabled {
            return Err(State::Disabled);
        }
        let package = self
            .marketplace
            .packages
            .get(app)
            .and_then(|versions| versions.iter().find(|package| same_release(entry, package)))
            .filter(|package| self.marketplace.shares_runtime_schema(package))
            .ok_or(State::ReleaseMismatch)?;
        let consent = entry.settings["accepted_capabilities"]
            .as_array()
            .ok_or(State::ConsentRequired)?;
        if package.payload.capabilities.iter().any(|capability| {
            !consent
                .iter()
                .any(|value| value.as_str() == Some(capability.as_str()))
        }) {
            return Err(State::ConsentRequired);
        }
        if package.payload.requires_subscription && !entitled {
            return Err(State::EntitlementRequired);
        }
        Ok(package)
    }

    fn enabled_release<'a>(
        &'a self,
        app: &str,
        installed: &BTreeMap<String, InstalledAppRecord>,
        entitled: &BTreeSet<String>,
    ) -> Option<&'a VerifiedPackage> {
        let package = self
            .installed_release(app, installed.get(app), entitled.contains(app))
            .ok()?;
        let mut pending: Vec<&str> = package
            .payload
            .app
            .dependencies
            .iter()
            .map(String::as_str)
            .collect();
        let mut visited = BTreeSet::new();
        while let Some(id) = pending.pop() {
            if !visited.insert(id) {
                continue;
            }
            let module = self.registry.application(id)?;
            let entry = installed.get(id);
            if self.marketplace.current(id).is_some() {
                self.installed_release(id, entry, entitled.contains(id))
                    .ok()?;
            } else if entry.is_some_and(|entry| !entry.enabled || digest(entry).is_some()) {
                return None;
            }
            pending.extend(module.dependencies.iter().map(String::as_str));
        }
        Some(package)
    }

    async fn installed_apps_by_id(
        &self,
        tenant: Uuid,
    ) -> Result<BTreeMap<String, InstalledAppRecord>> {
        Ok(self
            .store
            .list_installed_apps(tenant)
            .await?
            .into_iter()
            .map(|entry| (entry.app_id.clone(), entry))
            .collect())
    }

    async fn entitled_apps(&self, tenant: Uuid) -> Result<BTreeSet<String>> {
        if self.marketplace.packages.values().all(|versions| {
            versions
                .iter()
                .all(|package| !package.payload.requires_subscription)
        }) {
            return Ok(BTreeSet::new());
        }
        Ok(self
            .store
            .marketplace_entitlements(tenant)
            .await?
            .into_iter()
            .filter(Entitlement::active)
            .map(|entry| entry.app_id)
            .collect())
    }

    pub async fn active_marketplace_release(
        &self,
        tenant: Uuid,
        app: &str,
    ) -> Result<Option<&VerifiedPackage>> {
        if self.marketplace.current(app).is_none() {
            return Ok(None);
        }
        let installed = self.installed_apps_by_id(tenant).await?;
        let entitled = self.entitled_apps(tenant).await?;
        Ok(self.enabled_release(app, &installed, &entitled))
    }

    /// Read the activation time from the very same installation snapshot used
    /// to check the digest, consent, entitlement and transitive dependencies.
    pub async fn activation_revision(&self, tenant: Uuid, app: &str, expected_digest: &str) -> Result<Option<i64>> {
        let installed = self.installed_apps_by_id(tenant).await?;
        let entitled = self.entitled_apps(tenant).await?;
        Ok(self.enabled_release(app, &installed, &entitled)
            .filter(|release| release.digest == expected_digest)
            .and_then(|_| installed.get(app))
            .map(|record| record.upgraded_at.timestamp_micros()))
    }

    pub async fn enabled_app_manifests(&self, tenant: Uuid) -> Result<Vec<ovf_core::AppManifest>> {
        let installed = self.installed_apps_by_id(tenant).await?;
        let entitled = self.entitled_apps(tenant).await?;
        Ok(self
            .registry
            .applications()
            .into_iter()
            .filter_map(|app| {
                if self.marketplace.current(&app.id).is_some() {
                    self.enabled_release(&app.id, &installed, &entitled)
                        .map(|package| package.payload.app.clone())
                } else if installed
                    .get(&app.id)
                    .is_none_or(|entry| entry.enabled && digest(entry).is_none())
                {
                    Some(app)
                } else {
                    None
                }
            })
            .collect())
    }

    pub async fn enabled_doctypes(&self, tenant: Uuid) -> Result<Vec<ovf_core::RegisteredDocType>> {
        Ok(self
            .enabled_app_manifests(tenant)
            .await?
            .into_iter()
            .flat_map(|app| {
                let app_id = app.id;
                app.doctypes
                    .into_iter()
                    .map(move |metadata| ovf_core::RegisteredDocType {
                        app: app_id.clone(),
                        metadata,
                    })
            })
            .collect())
    }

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
        self.reviewed_release(&input)?;
        self.install_or_upgrade_app(actor,InstallAppInput{app_id:input.app_id,enabled:Some(true),settings:json!({"marketplace_digest":input.digest,"accepted_capabilities":input.accept_capabilities})}).await
    }

    pub async fn preview_marketplace_install(
        &self,
        actor: &Principal,
        input: MarketplaceInstall,
    ) -> Result<MarketplaceInstallPreview> {
        self.authorizer.authorize(
            actor,
            actor.tenant_id(),
            "_system",
            "apps",
            None,
            Action::ManageSchema,
        )?;
        let package = self.reviewed_release(&input)?;
        let accepted: BTreeSet<&str> = input
            .accept_capabilities
            .iter()
            .map(String::as_str)
            .collect();
        self.assess_package_install(actor.tenant_id(), package, &accepted)
            .await
    }

    fn reviewed_release(&self, input: &MarketplaceInstall) -> Result<&VerifiedPackage> {
        let package = self
            .marketplace
            .current(&input.app_id)
            .ok_or(EngineError::NotFound)?;
        if package.payload.app.version != input.version || package.digest != input.digest {
            return Err(EngineError::Conflict(
                "package version or digest changed; review again".into(),
            ));
        }
        Ok(package)
    }

    pub(super) async fn authorize_package_install(
        &self,
        actor: &Principal,
        app: &str,
        settings: &Value,
    ) -> Result<()> {
        let Some(package) = self.marketplace.current(app) else {
            if !settings["marketplace_digest"].is_null() {
                return Err(EngineError::BadRequest(
                    "marketplace_digest is reserved for signed applications".into(),
                ));
            }
            return Ok(());
        };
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
        let accepted = accepted.iter().filter_map(Value::as_str).collect();
        let report = self
            .assess_package_install(actor.tenant_id(), package, &accepted)
            .await?;
        use MarketplaceInstallBlocker as Blocker;
        match report.blockers.first() {
            None => Ok(()),
            Some(Blocker::RuntimeUnavailable) => Err(EngineError::Conflict(
                "verified package runtime is unavailable".into(),
            )),
            Some(Blocker::Downgrade) => Err(EngineError::Conflict(
                "installed package cannot be downgraded".into(),
            )),
            Some(Blocker::InstalledReleaseUnverified) => Err(EngineError::Conflict(
                "installed package version and digest must match the verified upgrade chain".into(),
            )),
            Some(Blocker::MissingCapabilities | Blocker::EntitlementRequired) => {
                Err(EngineError::Denied)
            }
            Some(Blocker::DependencyUnavailable) => {
                let blocked: Vec<_> = report
                    .dependencies
                    .iter()
                    .filter(|dependency| dependency.state != MarketplaceDependencyState::Ready)
                    .map(|dependency| dependency.app_id.as_str())
                    .collect();
                Err(EngineError::Conflict(format!(
                    "required dependencies are unavailable: {}",
                    blocked.join(", ")
                )))
            }
        }
    }

    async fn assess_package_install(
        &self,
        tenant: Uuid,
        target: &VerifiedPackage,
        accepted: &BTreeSet<&str>,
    ) -> Result<MarketplaceInstallPreview> {
        use MarketplaceInstallBlocker as Blocker;

        let app_id = &target.payload.app.id;
        let installed = self.installed_apps_by_id(tenant).await?;
        let entitled = self.entitled_apps(tenant).await?;
        let manifests: BTreeMap<_, _> = self
            .registry
            .applications()
            .into_iter()
            .map(|app| (app.id.clone(), app))
            .collect();
        let installed_target = installed.get(app_id);
        let mut blockers = Vec::new();
        if manifests.get(app_id) != Some(&target.payload.app) {
            blockers.push(Blocker::RuntimeUnavailable);
        }
        let mut verified_chain = vec![target.payload.app.version];
        if let Some(entry) = installed_target {
            if entry
                .installed_version
                .parse::<u32>()
                .is_ok_and(|v| v > target.payload.app.version)
            {
                blockers.push(Blocker::Downgrade);
                verified_chain.clear();
            } else if let Some(chain) = self.marketplace.packages.get(app_id).and_then(|versions| {
                versions
                    .iter()
                    .position(|package| same_release(entry, package))
                    .map(|start| &versions[start..])
            }) {
                verified_chain = chain
                    .iter()
                    .map(|package| package.payload.app.version)
                    .collect();
            } else {
                blockers.push(Blocker::InstalledReleaseUnverified);
                verified_chain.clear();
            }
        }
        let missing_capabilities: Vec<_> = target
            .payload
            .capabilities
            .iter()
            .filter(|capability| !accepted.contains(capability.as_str()))
            .cloned()
            .collect();
        if !missing_capabilities.is_empty() {
            blockers.push(Blocker::MissingCapabilities);
        }
        let entitlement_active = entitled.contains(app_id);
        if target.payload.requires_subscription && !entitlement_active {
            blockers.push(Blocker::EntitlementRequired);
        }

        let mut pending = VecDeque::from_iter(target.payload.app.dependencies.iter().cloned());
        let mut visited = BTreeSet::new();
        let mut dependencies = Vec::new();
        while let Some(id) = pending.pop_front() {
            if !visited.insert(id.clone()) {
                continue;
            }
            let record = installed.get(&id);
            let manifest = manifests.get(&id);
            let package = self.marketplace.current(&id);
            if let Some(manifest) = manifest {
                pending.extend(manifest.dependencies.iter().cloned());
            }
            use MarketplaceDependencyState as State;
            let (state, active) = match (manifest, package) {
                (Some(app), Some(package)) if app.version == package.payload.app.version => {
                    match self.installed_release(&id, record, entitled.contains(&id)) {
                        Ok(active) => (State::Ready, Some(active)),
                        Err(reason) => (reason, None),
                    }
                }
                (Some(_), None) if record.is_some_and(|entry| digest(entry).is_some()) => {
                    (State::ReleaseMismatch, None)
                }
                (Some(_), None) if record.is_none_or(|entry| entry.enabled) => (State::Ready, None),
                (Some(_), None) => (State::Disabled, None),
                _ => (State::Unavailable, None),
            };
            dependencies.push(MarketplaceDependencyCheck {
                app_id: id,
                installed_version: record.map(|entry| entry.installed_version.clone()),
                installed_digest: record.and_then(digest).map(str::to_owned),
                runtime_version: active
                    .or(package)
                    .map(|package| package.payload.app.version)
                    .or_else(|| manifest.map(|app| app.version)),
                runtime_digest: active.or(package).map(|package| package.digest.clone()),
                state,
            });
        }
        if dependencies
            .iter()
            .any(|dependency| dependency.state != MarketplaceDependencyState::Ready)
        {
            blockers.push(Blocker::DependencyUnavailable);
        }
        Ok(MarketplaceInstallPreview {
            app_id: app_id.clone(),
            installed_version: installed_target.map(|entry| entry.installed_version.clone()),
            installed_digest: installed_target.and_then(digest).map(str::to_owned),
            target_version: target.payload.app.version,
            target_digest: target.digest.clone(),
            verified_chain,
            missing_capabilities,
            entitlement_required: target.payload.requires_subscription,
            entitlement_active,
            dependencies,
            ready: blockers.is_empty(),
            blockers,
        })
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
