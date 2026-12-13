use super::{EngineError, Result, Uuid};

// Retain the raw key for lookups, older snapshots and existing API clients.
// Internal keys are excluded from target aliases and fit the 100-character limit.
pub(crate) fn link_key(field: &str) -> String {
    if field.len() <= 94 {
        format!("@link:{field}")
    } else {
        format!("@link:#{}", crate::blob::sha256_hex(field.as_bytes()))
    }
}

pub(super) fn single_target(mut ids: impl Iterator<Item = Uuid>) -> Result<Option<Uuid>> {
    let id = ids.next();
    if ids.next().is_some() {
        return Err(EngineError::Conflict("ambiguous unique Link target".into()));
    }
    Ok(id)
}

pub(super) fn bindings(
    values: &[(String, String)],
) -> impl Iterator<Item = Result<(&str, &str, Uuid)>> {
    values
        .iter()
        .filter(|(key, _)| key.starts_with("@link:"))
        .map(|(key, id)| {
            let invalid = || EngineError::Internal("invalid unique Link reservation".into());
            let (field, raw) = values
                .iter()
                .find(|(name, _)| !name.starts_with('@') && link_key(name) == *key)
                .ok_or_else(invalid)?;
            Ok((
                field.as_str(),
                raw.as_str(),
                Uuid::parse_str(id).map_err(|_| invalid())?,
            ))
        })
}

pub(super) fn changed() -> EngineError {
    EngineError::Conflict("unique Link target changed during write".into())
}

pub(super) fn check_owners(
    aliases: super::UpdateUniqueReservations,
    owner: Option<Uuid>,
) -> Result<()> {
    for ((field, _), existing) in aliases {
        if Some(existing) != owner {
            return Err(EngineError::Conflict(format!(
                "duplicate Link for unique field '{field}'"
            )));
        }
    }
    Ok(())
}
