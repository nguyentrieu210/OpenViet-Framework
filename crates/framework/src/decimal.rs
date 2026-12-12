//! Shared native and WebAssembly decimal rules. No floating point or allocation.
use core::cmp::Ordering;

pub(crate) fn is_valid_decimal(raw: &str, max_scale: Option<u8>) -> Result<(), &'static str> {
    if raw.is_empty() || raw.trim() != raw {
        return Err("decimal must not have leading or trailing whitespace");
    }
    let unsigned = raw
        .strip_prefix('-')
        .or_else(|| raw.strip_prefix('+'))
        .unwrap_or(raw);
    if unsigned.is_empty() {
        return Err("invalid decimal");
    }
    let mut parts = unsigned.split('.');
    let int_part = parts.next().unwrap_or("");
    let frac_part = parts.next();
    if parts.next().is_some() {
        return Err("invalid decimal");
    }
    if int_part.is_empty() || !int_part.bytes().all(|b| b.is_ascii_digit()) {
        return Err("invalid decimal");
    }
    let frac_len = match frac_part {
        None => 0,
        Some(f) => {
            if f.is_empty() || !f.bytes().all(|b| b.is_ascii_digit()) {
                return Err("invalid decimal");
            }
            f.len()
        }
    };
    if int_part.len() + frac_len > 38 {
        return Err("decimal exceeds maximum precision");
    }
    if let Some(limit) = max_scale {
        if frac_len > usize::from(limit) {
            return Err("decimal exceeds allowed scale");
        }
    }
    Ok(())
}

fn parts(text: &str) -> Option<(bool, &str, &str)> {
    is_valid_decimal(text, None).ok()?;
    let unsigned = text.trim_start_matches(['-', '+']);
    let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, ""));
    let whole = whole.trim_start_matches('0');
    let fraction = fraction.trim_end_matches('0');
    Some((
        text.starts_with('-') && (!whole.is_empty() || !fraction.is_empty()),
        whole,
        fraction,
    ))
}

/// Compare decimal strings with at most 38 digits, ignoring insignificant zeros.
pub fn compare_decimal_strings(left: &str, right: &str) -> Option<Ordering> {
    let (ln, lw, lf) = parts(left)?;
    let (rn, rw, rf) = parts(right)?;
    if ln != rn {
        return Some(rn.cmp(&ln));
    }
    // With trailing zeros removed, a longer matching prefix has a non-zero suffix.
    let order = lw
        .len()
        .cmp(&rw.len())
        .then_with(|| lw.cmp(rw))
        .then_with(|| lf.cmp(rf));
    Some(if ln { order.reverse() } else { order })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sign_scale_and_precision() {
        assert_eq!(
            compare_decimal_strings("-0.000", "+000"),
            Some(Ordering::Equal)
        );
        assert_eq!(
            compare_decimal_strings("-1.20001", "-1.20"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_decimal_strings("0.12", "0.1200001"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_decimal_strings(&"9".repeat(38), "0"),
            Some(Ordering::Greater)
        );
        assert_eq!(compare_decimal_strings(&"9".repeat(39), "0"), None);
        assert!(is_valid_decimal("1.234", Some(2)).is_err());
    }
}
