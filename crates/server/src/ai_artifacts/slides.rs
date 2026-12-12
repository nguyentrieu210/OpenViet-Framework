use super::{
    error,
    office::{relationships, xml},
    Archive, Result, Snapshot, StatusCode,
};

const NS: &str = r#"xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships""#;
const TREE: &str = r#"<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>"#;
const MAP: &str = r#"<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>"#;

// Dimensions in points, converted to EMUs. Each value remains an editable text shape.
fn box_text(id: u32, rect: [u32; 4], text: &str, size: u32, fg: &str, bg: &str) -> String {
    let [x, y, w, h] = rect.map(|v| v * 12700);
    let sz = size * 100;
    let body = xml(text);
    format!(
        r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="Text {id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="{bg}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>
<p:txBody><a:bodyPr anchor="ctr" lIns="127000" rIns="127000" tIns="0" bIns="0"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="vi-VN" sz="{sz}"><a:solidFill><a:srgbClr val="{fg}"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>{body}</a:t></a:r></a:p></p:txBody></p:sp>"#
    )
}

impl Snapshot {
    fn slide_lines(&self) -> Result<Vec<(usize, String)>> {
        let mut lines = Vec::new();
        for (n, value) in self.rows() {
            for line in value.replace("\r\n", "\n").replace('\r', "\n").split('\n') {
                let chars: Vec<_> = line.replace('\t', "    ").chars().collect();
                if chars.is_empty() {
                    lines.push((n, String::new()))
                }
                for chunk in chars.chunks(55) {
                    lines.push((n, chunk.iter().collect()));
                }
            }
            if lines.len() > 8 * 64 {
                return Err(error(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "Vượt 64 trang chiếu. Hãy chọn ít dòng hơn.",
                ));
            }
        }
        Ok(lines)
    }

    pub(super) fn pptx(&self) -> Result<Vec<u8>> {
        let lines = self.slide_lines()?;
        let count = lines.len().div_ceil(8);
        let names: Vec<_> = (1..=count)
            .map(|i| format!("ppt/slides/slide{i}.xml"))
            .collect();
        let mut parts = vec![
            ("ppt/presentation.xml", "presentationml.presentation.main"),
            (
                "ppt/slideMasters/slideMaster1.xml",
                "presentationml.slideMaster",
            ),
            (
                "ppt/slideLayouts/slideLayout1.xml",
                "presentationml.slideLayout",
            ),
            ("ppt/theme/theme1.xml", "theme"),
        ];
        parts.extend(names.iter().map(|p| (p.as_str(), "presentationml.slide")));
        let mut z = Archive::package("ppt/presentation.xml", &parts)?;
        z.add("ppt/theme/theme1.xml", include_str!("theme.xml"))?;
        z.add("ppt/slideMasters/slideMaster1.xml",format!(r#"<p:sldMaster {NS}><p:cSld>{TREE}</p:spTree></p:cSld>
<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>"#))?;
        z.add(
            "ppt/slideMasters/_rels/slideMaster1.xml.rels",
            relationships(&[
                ("slideLayout", "../slideLayouts/slideLayout1.xml"),
                ("theme", "../theme/theme1.xml"),
            ]),
        )?;
        z.add("ppt/slideLayouts/slideLayout1.xml",format!(r#"<p:sldLayout {NS} type="blank" preserve="1"><p:cSld name="OpenViet">{TREE}</p:spTree></p:cSld>{MAP}</p:sldLayout>"#))?;
        z.add(
            "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
            relationships(&[("slideMaster", "../slideMasters/slideMaster1.xml")]),
        )?;
        let mut rels = vec![("slideMaster", "slideMasters/slideMaster1.xml")];
        let mut ids = String::new();
        for (i, rows) in lines.chunks(8).enumerate() {
            let page = i + 1;
            let mut shapes=box_text(2,[36,12,885,24],&format!("OPENVIET    /    TRỢ LÝ BẢNG                                                  {page}  /  {count}"),12,"15579C","FFFFFF");
            shapes += &box_text(
                3,
                [36, 38, 885, 62],
                &self.title,
                if self.title.chars().count() > 65 {
                    16
                } else {
                    24
                },
                "153151",
                "FFFFFF",
            );
            shapes += &box_text(4, [36, 105, 94, 44], "Dòng", 15, "FFFFFF", "153151");
            shapes += &box_text(
                5,
                [130, 105, 791, 44],
                &self.label,
                if self.label.chars().count() > 60 {
                    12
                } else {
                    16
                },
                "FFFFFF",
                "15579C",
            );
            for (j, (num, v)) in rows.iter().enumerate() {
                let y = 151 + j as u32 * 42;
                let id = 6 + 2 * j as u32;
                let bg = if j % 2 == 0 { "EAF2FC" } else { "F5F8FC" };
                shapes += &box_text(id, [36, y, 94, 41], &num.to_string(), 14, "15579C", bg);
                shapes += &box_text(id + 1, [130, y, 791, 41], v, 15, "153151", bg);
            }
            shapes += &box_text(
                22,
                [36, 495, 885, 26],
                &self.subtitle(),
                12,
                "395F84",
                "FFFFFF",
            );
            z.add(
                &names[i],
                format!(r#"<p:sld {NS}><p:cSld>{TREE}{shapes}</p:spTree></p:cSld>{MAP}</p:sld>"#),
            )?;
            z.add(
                &format!("ppt/slides/_rels/slide{page}.xml.rels"),
                relationships(&[("slideLayout", "../slideLayouts/slideLayout1.xml")]),
            )?;
            rels.push(("slide", &names[i][4..]));
            ids += &format!(r#"<p:sldId id="{}" r:id="rId{}"/>"#, 256 + i, page + 1);
        }
        z.add("ppt/_rels/presentation.xml.rels", relationships(&rels))?;
        z.add("ppt/presentation.xml",format!(r#"<p:presentation {NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>"#))?;
        z.finish()
    }
}
