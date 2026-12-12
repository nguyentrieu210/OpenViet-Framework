use super::{decimal, Archive, Result, Snapshot};

pub(super) fn xml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\r', "&#13;")
}
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
pub(super) fn relationships(items: &[(&str, &str)]) -> String {
    let mut result = String::from(
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    );
    for (i, (kind, path)) in items.iter().enumerate() {
        result += &format!(
            r#"<Relationship Id="rId{}" Type="{REL}/{kind}" Target="{path}"/>"#,
            i + 1
        );
    }
    result + "</Relationships>"
}
impl Archive {
    pub(super) fn package(main: &str, parts: &[(&str, &str)]) -> Result<Self> {
        let mut z = Self::new();
        z.add("_rels/.rels", relationships(&[("officeDocument", main)]))?;
        let mut types = String::from(
            r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>"#,
        );
        for (file, kind) in parts {
            types += &format!(
                r#"<Override PartName="/{file}" ContentType="application/vnd.openxmlformats-officedocument.{kind}+xml"/>"#
            )
        }
        z.add("[Content_Types].xml", types + "</Types>")?;
        Ok(z)
    }
}

// Excel interprets _xHHHH_ escapes even in literal strings.
fn literal(value: &str) -> String {
    let mut text = String::new();
    for (i, c) in value.char_indices() {
        let remaining = &value.as_bytes()[i..];
        if c == '_'
            && remaining.len() >= 7
            && remaining[1].eq_ignore_ascii_case(&b'x')
            && remaining[2..6].iter().all(u8::is_ascii_hexdigit)
            && remaining[6] == b'_'
        {
            text.push_str("_x005F_");
        } else {
            text.push(c)
        }
    }
    xml(&text)
}
fn text_cell(addr: &str, value: &str, style: u8) -> String {
    format!(
        r#"<c r="{addr}" s="{style}" t="inlineStr"><is><t xml:space="preserve">{}</t></is></c>"#,
        literal(value)
    )
}
impl Snapshot {
    pub(super) fn xlsx(&self) -> Result<Vec<u8>> {
        let mut z = Archive::package(
            "xl/workbook.xml",
            &[
                ("xl/workbook.xml", "spreadsheetml.sheet.main"),
                ("xl/worksheets/sheet1.xml", "spreadsheetml.worksheet"),
                ("xl/styles.xml", "spreadsheetml.styles"),
            ],
        )?;
        z.add("xl/workbook.xml",format!(r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><sheets><sheet name="Dữ liệu" sheetId="1" r:id="rId1"/></sheets></workbook>"#))?;
        z.add(
            "xl/_rels/workbook.xml.rels",
            relationships(&[
                ("worksheet", "worksheets/sheet1.xml"),
                ("styles", "styles.xml"),
            ]),
        )?;
        z.add("xl/styles.xml", include_str!("styles.xml"))?;
        let end = 3 + self.cells.len();
        let mut sheet = format!(
            r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B{end}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="14" customWidth="1"/><col min="2" max="2" width="72" customWidth="1"/></cols><sheetData>"#
        );
        for (i, v) in [self.title.clone(), self.subtitle()].iter().enumerate() {
            let n = i + 1;
            sheet += &format!(
                r#"<row r="{n}" ht="{}" customHeight="1">{}</row>"#,
                if i == 0 { 56 } else { 24 },
                text_cell(&format!("A{n}"), v, n as u8)
            );
        }
        sheet += &format!(
            r#"<row r="3" ht="48" customHeight="1">{}{}</row>"#,
            text_cell("A3", "Dòng", 3),
            text_cell("B3", &self.label, 3)
        );
        for (i, (num, value)) in self.rows().enumerate() {
            let n = i + 4;
            let style = 4 + (i % 2) as u8;
            // Keep IDs and values beyond Excel's precision as text. Never emit formulas.
            let cell = if self.numeric
                && decimal(value)
                && value.bytes().filter(u8::is_ascii_digit).count() <= 15
            {
                format!(
                    r#"<c r="B{n}" s="{style}"><v>{}</v></c>"#,
                    value.trim_start_matches('+')
                )
            } else {
                text_cell(&format!("B{n}"), value, style)
            };
            sheet +=
                &format!(r#"<row r="{n}"><c r="A{n}" s="{style}"><v>{num}</v></c>{cell}</row>"#);
        }
        sheet += &format!(
            r#"</sheetData><autoFilter ref="A3:B{end}"/><mergeCells count="2"><mergeCell ref="A1:B1"/><mergeCell ref="A2:B2"/></mergeCells><pageMargins left="0.4" right="0.4" top="0.6" bottom="0.6" header="0.25" footer="0.25"/></worksheet>"#
        );
        z.add("xl/worksheets/sheet1.xml", sheet)?;
        z.finish()
    }

    pub(super) fn docx(&self) -> Result<Vec<u8>> {
        let mut z = Archive::package(
            "word/document.xml",
            &[("word/document.xml", "wordprocessingml.document.main")],
        )?;
        let mut doc = format!(
            r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:rPr><w:b/><w:color w:val="1365A5"/><w:sz w:val="19"/></w:rPr><w:t>OPENVIET    /    TRỢ LÝ BẢNG</w:t></w:r></w:p>
<w:p><w:r><w:rPr><w:b/><w:color w:val="153151"/><w:sz w:val="38"/></w:rPr><w:t>{}</w:t></w:r></w:p>
<w:p><w:pPr><w:spacing w:after="280"/></w:pPr><w:r><w:rPr><w:color w:val="456481"/></w:rPr><w:t>{}</w:t></w:r></w:p>
<w:tbl><w:tblPr><w:tblW w:w="9400" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="95" w:type="dxa"/><w:left w:w="140" w:type="dxa"/><w:bottom w:w="95" w:type="dxa"/><w:right w:w="140" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="1450"/><w:gridCol w:w="7950"/></w:tblGrid>"#,
            xml(&self.title),
            self.subtitle()
        );
        for (i, (n, v)) in std::iter::once((0, self.label.as_str()))
            .chain(self.rows())
            .enumerate()
        {
            let (row, fill, color) = if i == 0 {
                ("Dòng".to_owned(), "15467C", "FFFFFF")
            } else {
                (
                    n.to_string(),
                    if i % 2 == 0 { "EBF2FB" } else { "F6F9FC" },
                    "172E49",
                )
            };
            doc += if i == 0 {
                "<w:tr><w:trPr><w:tblHeader/></w:trPr>"
            } else {
                "<w:tr>"
            };
            for (width, text) in [(1450, row.as_str()), (7950, v)] {
                let value = xml(&text.replace("\r\n", "\n").replace('\r', "\n"))
                    .replace('\n', r#"</w:t><w:br/><w:t xml:space="preserve">"#)
                    .replace('\t', r#"</w:t><w:tab/><w:t xml:space="preserve">"#);
                doc += &format!(
                    r#"<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/><w:shd w:val="clear" w:fill="{fill}"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr><w:r><w:rPr><w:color w:val="{color}"/><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">{value}</w:t></w:r></w:p></w:tc>"#
                );
            }
            doc += "</w:tr>";
        }
        doc += r#"</w:tbl><w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>"#;
        z.add("word/document.xml", doc)?;
        z.finish()
    }
}
