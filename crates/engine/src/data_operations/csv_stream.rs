//! CSV parsing resumes only at a completed record boundary, never at an arbitrary chunk edge.
use super::{MAX_CELL_BYTES, MAX_CSV_ROW_BYTES};
use crate::error::{EngineError, Result};
use csv_core::{ReadRecordResult, Reader};
use std::collections::BTreeSet;

#[derive(Debug)]
pub struct CsvBatch {
    pub records: Vec<Vec<String>>,
    pub consumed: usize,
    pub ended: bool,
}
fn bad(message: &str) -> EngineError {
    EngineError::BadRequest(message.into())
}

pub fn validate_headers(headers: &[String]) -> Result<()> {
    let mut seen = BTreeSet::new();
    if headers.is_empty() || headers.len() > 100 {
        return Err(bad("CSV/XLSX requires 1..100 named columns"));
    }
    for name in headers {
        if name.is_empty()
            || name.len() > 200
            || name.chars().any(char::is_control)
            || !seen.insert(name)
        {
            return Err(bad(
                "headers must be nonempty unique names of at most 200 bytes",
            ));
        }
    }
    Ok(())
}

/// csv-core deliberately accepts malformed quoting. Enforce strict quoted-field syntax separately.
fn validate_quotes(bytes: &[u8]) -> Result<()> {
    let mut quoted = false;
    let mut after_quote = false;
    let mut start = true;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if quoted {
            if b == b'"' {
                if bytes.get(i + 1) == Some(&b'"') {
                    i += 1;
                } else {
                    quoted = false;
                    after_quote = true;
                }
            }
        } else if after_quote {
            if b == b',' {
                after_quote = false;
                start = true;
            } else if !matches!(b, b'\r' | b'\n') {
                return Err(bad("unexpected data after a quoted CSV field"));
            }
        } else if b == b'"' {
            if !start {
                return Err(bad("quote in an unquoted CSV field"));
            }
            quoted = true;
            start = false;
        } else if b == b',' {
            start = true;
        } else if !matches!(b, b'\r' | b'\n') {
            start = false;
        }
        i += 1;
    }
    if quoted {
        return Err(bad("unterminated quoted CSV field"));
    }
    Ok(())
}

pub fn parse_batch(input: &[u8], eof: bool, max_records: usize, first: bool) -> Result<CsvBatch> {
    let mut reader = Reader::new();
    let mut position = if first && input.starts_with(&[0xef, 0xbb, 0xbf]) {
        3
    } else {
        0
    };
    let mut record_start = position;
    let mut committed = position;
    let mut output = vec![0u8; 64 * 1024];
    let mut ends = [0usize; 101];
    let mut written = 0;
    let mut fields = 0;
    let mut records = Vec::new();
    loop {
        if position == input.len() && !eof {
            return Ok(CsvBatch {
                records,
                consumed: committed,
                ended: false,
            });
        }
        let (state, nin, nout, nend) = reader.read_record(
            &input[position..],
            &mut output[written..],
            &mut ends[fields..],
        );
        position += nin;
        written += nout;
        fields += nend;
        match state {
            ReadRecordResult::Record => {
                if fields > 100 {
                    return Err(bad("CSV row has more than 100 columns"));
                }
                validate_quotes(&input[record_start..position])?;
                let mut record = Vec::with_capacity(fields);
                let mut begin = 0;
                for &end in ends.iter().take(fields) {
                    if end - begin > MAX_CELL_BYTES {
                        return Err(bad("CSV cell exceeds 64 KiB"));
                    }
                    record.push(
                        std::str::from_utf8(&output[begin..end])
                            .map_err(|_| bad("CSV must be valid UTF-8"))?
                            .to_owned(),
                    );
                    begin = end;
                }
                records.push(record);
                committed = position;
                record_start = position;
                written = 0;
                fields = 0;
                if records.len() >= max_records {
                    return Ok(CsvBatch {
                        records,
                        consumed: committed,
                        ended: eof && position == input.len(),
                    });
                }
            }
            ReadRecordResult::InputEmpty => {
                if input[record_start..position]
                    .iter()
                    .all(|b| matches!(b, b'\r' | b'\n'))
                {
                    committed = position;
                }
                if position - record_start > MAX_CSV_ROW_BYTES {
                    return Err(bad("CSV record exceeds 8 MiB"));
                }
                if !eof {
                    return Ok(CsvBatch {
                        records,
                        consumed: committed,
                        ended: false,
                    });
                }
            }
            ReadRecordResult::OutputFull => {
                if output.len() >= MAX_CSV_ROW_BYTES {
                    return Err(bad("CSV record exceeds 8 MiB"));
                }
                output.resize((output.len() * 2).min(MAX_CSV_ROW_BYTES), 0);
            }
            ReadRecordResult::OutputEndsFull => {
                return Err(bad("CSV row has more than 100 columns"))
            }
            ReadRecordResult::End => {
                return Ok(CsvBatch {
                    records,
                    consumed: position,
                    ended: true,
                })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resumed_chunks_preserve_quoted_newlines_utf8_and_final_record() {
        let bytes = "\u{feff}name,note\r\nViệt,\"a\nb,\"\"c\"\"\"\r\nLast,no-newline".as_bytes();
        let first = parse_batch(&bytes[..24], false, 100, true).unwrap();
        assert_eq!(
            first.records,
            vec![vec!["name".to_string(), "note".to_string()]]
        );
        let second = parse_batch(&bytes[first.consumed..], true, 100, false).unwrap();
        assert_eq!(second.records[0], vec!["Việt", "a\nb,\"c\""]);
        assert_eq!(second.records[1], vec!["Last", "no-newline"]);
        assert_eq!(first.consumed + second.consumed, bytes.len());
    }
    #[test]
    fn rejects_malformed_quotes_and_invalid_utf8() {
        assert!(parse_batch(b"a,b\n\"unterminated,x", true, 100, true).is_err());
        assert!(parse_batch(b"a,b\nx,\"y\"junk\n", true, 100, true).is_err());
        assert!(parse_batch(b"a,b\nx,\xff\n", true, 100, true).is_err());
    }
}
