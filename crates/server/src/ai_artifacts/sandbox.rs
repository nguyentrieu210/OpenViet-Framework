//! A small, closed recipe language. There is no script, import, I/O or callback opcode.
//! Steps operate on a private copy and preserve source row numbers.
use super::{invalid, Result};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Step {
    Trim,
    Upper,
    Lower,
    NormalizeSpaces,
}

pub(super) fn execute(mut cells: Vec<String>, steps: &[Step]) -> Result<Vec<String>> {
    for step in steps {
        let mut size = 0;
        for cell in &mut cells {
            *cell = match step {
                Step::Trim => cell.trim().into(),
                Step::Upper => cell.to_uppercase(),
                Step::Lower => cell.to_lowercase(),
                Step::NormalizeSpaces => cell.split_whitespace().collect::<Vec<_>>().join(" "),
            };
            size += cell.len();
            if cell.len() > 1024 || size > 16000 {
                return Err(invalid());
            }
        }
    }
    Ok(cells)
}
