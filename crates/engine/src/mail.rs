//! Configured SMTP delivery for durable notification jobs. No credentials in tenant data.
use crate::error::{EngineError, Result};
use async_trait::async_trait;
use lettre::{
    message::{header::ContentType, Mailbox},
    transport::smtp::{authentication::Credentials, client::{Certificate, Tls, TlsParameters}},
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
};
use std::{env, sync::Arc, time::Duration};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutboundEmail {
    pub message_id: String,
    pub recipient: String,
    pub subject: String,
    pub body: String,
}

#[async_trait]
pub trait MailSender: Send + Sync {
    fn configured(&self) -> bool;
    async fn send(&self, message: OutboundEmail) -> Result<()>;
}

pub struct DisabledMailSender;
#[async_trait]
impl MailSender for DisabledMailSender {
    fn configured(&self) -> bool {
        false
    }
    async fn send(&self, _message: OutboundEmail) -> Result<()> {
        Err(EngineError::Internal(
            "SMTP delivery is not configured".into(),
        ))
    }
}

// Deliberately no Debug implementation: configuration contains SMTP credentials.
pub struct SmtpConfig {
    pub host: String,
    pub port: u16,
    pub mode: String,
    pub from: String,
    pub username: Option<String>,
    pub password: Option<String>,
}
pub struct SmtpMailSender {
    transport: AsyncSmtpTransport<Tokio1Executor>,
    from: Mailbox,
}
pub fn valid_mailbox(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 320
        && !value.chars().any(char::is_control)
        && value.parse::<Mailbox>().is_ok()
}
impl SmtpMailSender {
    pub fn new(config: SmtpConfig) -> Result<Self> {
        Self::with_root(config, None)
    }

    fn with_root(config: SmtpConfig, root: Option<Certificate>) -> Result<Self> {
        if config.host.is_empty()
            || config.host.len() > 253
            || config
                .host
                .chars()
                .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '/' | '@' | '#' | '?'))
            || config.port == 0
        {
            return Err(EngineError::BadRequest("invalid SMTP host or port".into()));
        }
        if !valid_mailbox(&config.from) {
            return Err(EngineError::BadRequest(
                "invalid SMTP sender mailbox".into(),
            ));
        }
        if config.username.is_some() != config.password.is_some()
            || config.username.as_ref().is_some_and(String::is_empty)
            || config.password.as_ref().is_some_and(String::is_empty)
        {
            return Err(EngineError::BadRequest(
                "SMTP username and password must be configured together".into(),
            ));
        }
        let mut builder = match config.mode.as_str() {
            "starttls" => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&config.host),
            "tls" => AsyncSmtpTransport::<Tokio1Executor>::relay(&config.host),
            _ => {
                return Err(EngineError::BadRequest(
                    "SMTP mode must be starttls or tls".into(),
                ))
            }
        }
        .map_err(|_| EngineError::BadRequest("invalid SMTP TLS configuration".into()))?
        .port(config.port)
        .timeout(Some(Duration::from_secs(30)));
        if let Some(root) = root {
            let tls = TlsParameters::builder(config.host.clone())
                .add_root_certificate(root)
                .build()
                .map_err(|_| EngineError::BadRequest("invalid SMTP CA certificate".into()))?;
            builder = builder.tls(if config.mode == "tls" {
                Tls::Wrapper(tls)
            } else {
                Tls::Required(tls)
            });
        }
        if let (Some(user), Some(password)) = (config.username, config.password) {
            builder = builder.credentials(Credentials::new(user, password));
        }
        let from = config
            .from
            .parse()
            .map_err(|_| EngineError::BadRequest("invalid SMTP sender mailbox".into()))?;
        Ok(Self {
            transport: builder.build(),
            from,
        })
    }
    fn message(&self, input: OutboundEmail) -> Result<Message> {
        if !valid_mailbox(&input.recipient)
            || input.subject.len() > 200
            || input.subject.chars().any(char::is_control)
            || input.body.len() > 8000
            || input.message_id.chars().any(char::is_control)
        {
            return Err(EngineError::BadRequest("invalid outbound email".into()));
        }
        Message::builder()
            .from(self.from.clone())
            .to(input
                .recipient
                .parse()
                .map_err(|_| EngineError::BadRequest("invalid recipient mailbox".into()))?)
            .subject(input.subject)
            .message_id(Some(input.message_id))
            .header(ContentType::TEXT_PLAIN)
            .body(input.body)
            .map_err(|_| EngineError::BadRequest("invalid notification email body".into()))
    }
}
#[async_trait]
impl MailSender for SmtpMailSender {
    fn configured(&self) -> bool {
        true
    }
    async fn send(&self, input: OutboundEmail) -> Result<()> {
        let message = self.message(input)?;
        tokio::time::timeout(Duration::from_secs(45), self.transport.send(message))
            .await
            .map_err(|_| EngineError::Internal("SMTP acceptance timed out".into()))?
            .map_err(|_| {
                EngineError::Internal("SMTP relay rejected or could not accept the message".into())
            })?;
        Ok(())
    }
}
fn smtp_root(path: String) -> Result<Certificate> {
    let pem = std::fs::read(path)
        .map_err(|_| EngineError::BadRequest("cannot read OVF_SMTP_CA_FILE".into()))?;
    Certificate::from_pem(&pem)
        .map_err(|_| EngineError::BadRequest("invalid OVF_SMTP_CA_FILE".into()))
}
pub fn mailer_from_env() -> Result<Arc<dyn MailSender>> {
    let value = |key: &str| env::var(key).ok().filter(|v| !v.is_empty());
    let Some(host) = value("OVF_SMTP_HOST") else {
        if [
            "OVF_SMTP_CA_FILE",
            "OVF_SMTP_FROM",
            "OVF_SMTP_PORT",
            "OVF_SMTP_MODE",
            "OVF_SMTP_USERNAME",
            "OVF_SMTP_PASSWORD",
        ]
        .iter()
        .any(|k| value(k).is_some())
        {
            return Err(EngineError::BadRequest(
                "OVF_SMTP_HOST is required when SMTP options are configured".into(),
            ));
        }
        return Ok(Arc::new(DisabledMailSender));
    };
    let mode = value("OVF_SMTP_MODE").unwrap_or_else(|| "starttls".into());
    let default_port = if mode == "tls" { 465 } else { 587 };
    let port = value("OVF_SMTP_PORT")
        .map(|v| v.parse::<u16>())
        .transpose()
        .map_err(|_| EngineError::BadRequest("invalid OVF_SMTP_PORT".into()))?
        .unwrap_or(default_port);
    let from = value("OVF_SMTP_FROM")
        .ok_or_else(|| EngineError::BadRequest("OVF_SMTP_FROM is required".into()))?;
    let root = value("OVF_SMTP_CA_FILE").map(smtp_root).transpose()?;
    Ok(Arc::new(SmtpMailSender::with_root(SmtpConfig {
        host,
        port,
        mode,
        from,
        username: value("OVF_SMTP_USERNAME"),
        password: value("OVF_SMTP_PASSWORD"),
    }, root)?))
}

#[cfg(test)]
pub(crate) struct MockMailSender {
    pub messages: tokio::sync::Mutex<Vec<OutboundEmail>>,
    pub failures: std::sync::atomic::AtomicUsize,
}
#[cfg(test)]
impl MockMailSender {
    pub fn new(failures: usize) -> Self {
        Self {
            messages: tokio::sync::Mutex::new(Vec::new()),
            failures: std::sync::atomic::AtomicUsize::new(failures),
        }
    }
}
#[cfg(test)]
#[async_trait]
impl MailSender for MockMailSender {
    fn configured(&self) -> bool {
        true
    }
    async fn send(&self, message: OutboundEmail) -> Result<()> {
        if self
            .failures
            .try_update(
                std::sync::atomic::Ordering::SeqCst,
                std::sync::atomic::Ordering::SeqCst,
                |n| n.checked_sub(1),
            )
            .is_ok()
        {
            return Err(EngineError::Internal("mock temporary SMTP failure".into()));
        }
        self.messages.lock().await.push(message);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn smtp_requires_encryption_and_rejects_header_injection_without_connecting() {
        for mode in ["plain", "none", "opportunistic"] {
            assert!(SmtpMailSender::new(SmtpConfig {
                host: "smtp.example.invalid".into(),
                port: 587,
                mode: mode.into(),
                from: "sender@example.invalid".into(),
                username: None,
                password: None
            })
            .is_err());
        }
        assert!(!valid_mailbox(
            "victim@example.invalid\r\nBcc: attacker@example.invalid"
        ));
        let sender = SmtpMailSender::new(SmtpConfig {
            host: "smtp.example.invalid".into(),
            port: 587,
            mode: "starttls".into(),
            from: "OpenViet <sender@example.invalid>".into(),
            username: None,
            password: None,
        })
        .unwrap();
        let input = OutboundEmail {
            message_id: "<notification-id@openviet.invalid>".into(),
            recipient: "recipient@example.invalid".into(),
            subject: "Thông báo".into(),
            body: "Nội dung".into(),
        };
        assert!(sender.message(input.clone()).is_ok());
        let mut bad = input;
        bad.subject = "Title\r\nBcc: attacker@example.invalid".into();
        assert!(sender.message(bad).is_err());
    }

    #[test]
    fn smtp_ca_file_must_be_a_readable_pem_and_never_relaxes_tls() {
        let dir = env!("CARGO_MANIFEST_DIR");
        let ca = || smtp_root(format!("{dir}/tests/fixtures/smtp-test-ca.pem"));
        assert!(smtp_root(format!("{dir}/tests/fixtures/missing-ca.pem")).is_err());
        assert!(smtp_root(format!("{dir}/Cargo.toml")).is_err());
        let config = |mode: &str| SmtpConfig {
            host: "smtp.example.invalid".into(),
            port: 587,
            mode: mode.into(),
            from: "sender@example.invalid".into(),
            username: None,
            password: None,
        };
        for mode in ["starttls", "tls"] {
            assert!(SmtpMailSender::with_root(config(mode), Some(ca().unwrap())).is_ok());
        }
        assert!(SmtpMailSender::with_root(config("plain"), Some(ca().unwrap())).is_err());
    }
}
