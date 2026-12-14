//! 纯 Rust 原生文档格式互转（零 Python / 零 LibreOffice 依赖）
//!
//! 支持：
//! - PDF -> DOCX (OOXML), XLSX (OOXML), Markdown (.md), TXT (.txt)
//! - TXT / MD / DOCX -> PDF (经 C++ PDFium 引擎原生写入)

use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;

use flate2::write::DeflateEncoder;
use flate2::Compression;
use serde::Deserialize;

use crate::engine::NativeDocument;

#[derive(Deserialize)]
struct TextBlock {
    text: String,
    #[serde(default)]
    x: f32,
    #[serde(default)]
    y: f32,
}

fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if (c as u32) < 0x20 && c != '\n' && c != '\r' && c != '\t' => {}
            c => out.push(c),
        }
    }
    out
}

/// 最小化纯 Rust ZIP 写入器（使用 Deflate + CRC32）
struct ZipEntry {
    name: String,
    data: Vec<u8>,
}

fn write_zip(path: &Path, entries: &[ZipEntry]) -> Result<(), String> {
    let mut file = File::create(path).map_err(|e| format!("创建文件失败: {e}"))?;
    let mut central_dir = Vec::new();
    let mut offset: u32 = 0;

    for e in entries {
        let mut hasher = crc32fast::Hasher::new();
        hasher.update(&e.data);
        let crc = hasher.finalize();

        let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
        enc.write_all(&e.data).map_err(|err| err.to_string())?;
        let comp = enc.finish().map_err(|err| err.to_string())?;

        let name_bytes = e.name.as_bytes();
        let uncomp_len = e.data.len() as u32;
        let comp_len = comp.len() as u32;

        // Local file header
        let mut lfh = Vec::with_capacity(30 + name_bytes.len());
        lfh.extend_from_slice(&0x04034b50u32.to_le_bytes());
        lfh.extend_from_slice(&20u16.to_le_bytes()); // version needed
        lfh.extend_from_slice(&0u16.to_le_bytes()); // flags
        lfh.extend_from_slice(&8u16.to_le_bytes()); // deflate
        lfh.extend_from_slice(&0u16.to_le_bytes()); // mod time
        lfh.extend_from_slice(&0x5421u16.to_le_bytes()); // mod date
        lfh.extend_from_slice(&crc.to_le_bytes());
        lfh.extend_from_slice(&comp_len.to_le_bytes());
        lfh.extend_from_slice(&uncomp_len.to_le_bytes());
        lfh.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        lfh.extend_from_slice(&0u16.to_le_bytes()); // extra len
        lfh.extend_from_slice(name_bytes);

        file.write_all(&lfh).map_err(|err| err.to_string())?;
        file.write_all(&comp).map_err(|err| err.to_string())?;

        // Central directory header
        central_dir.extend_from_slice(&0x02014b50u32.to_le_bytes());
        central_dir.extend_from_slice(&20u16.to_le_bytes()); // version made by
        central_dir.extend_from_slice(&20u16.to_le_bytes()); // version needed
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&8u16.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0x5421u16.to_le_bytes());
        central_dir.extend_from_slice(&crc.to_le_bytes());
        central_dir.extend_from_slice(&comp_len.to_le_bytes());
        central_dir.extend_from_slice(&uncomp_len.to_le_bytes());
        central_dir.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0u32.to_le_bytes());
        central_dir.extend_from_slice(&offset.to_le_bytes());
        central_dir.extend_from_slice(name_bytes);

        offset = offset
            .checked_add(lfh.len() as u32 + comp_len)
            .ok_or_else(|| "ZIP 体积超出 4GB 限制".to_string())?;
    }

    let cd_size = central_dir.len() as u32;
    file.write_all(&central_dir).map_err(|err| err.to_string())?;

    // End of central directory
    let count = entries.len() as u16;
    let mut eocd = Vec::with_capacity(22);
    eocd.extend_from_slice(&0x06054b50u32.to_le_bytes());
    eocd.extend_from_slice(&0u16.to_le_bytes());
    eocd.extend_from_slice(&0u16.to_le_bytes());
    eocd.extend_from_slice(&count.to_le_bytes());
    eocd.extend_from_slice(&count.to_le_bytes());
    eocd.extend_from_slice(&cd_size.to_le_bytes());
    eocd.extend_from_slice(&offset.to_le_bytes());
    eocd.extend_from_slice(&0u16.to_le_bytes());
    file.write_all(&eocd).map_err(|err| err.to_string())?;
    Ok(())
}

fn extract_pages_blocks(pdf_path: &Path) -> Result<Vec<Vec<TextBlock>>, String> {
    let doc = NativeDocument::open(pdf_path)?;
    let num_pages = unsafe { pdf_core_sys::pdf_document_page_count(doc.as_ptr()) };
    if num_pages <= 0 {
        return Ok(Vec::new());
    }
    let mut pages = Vec::with_capacity(num_pages as usize);
    for p in 0..num_pages {
        let c_json = unsafe { pdf_core_sys::pdf_extract_text_objects(doc.as_ptr(), p) };
        if c_json.is_null() {
            pages.push(Vec::new());
            continue;
        }
        let s = unsafe { std::ffi::CStr::from_ptr(c_json) }
            .to_string_lossy()
            .into_owned();
        unsafe { pdf_core_sys::pdf_free_string(c_json) };
        let mut blocks: Vec<TextBlock> = serde_json::from_str(&s).unwrap_or_default();
        blocks.sort_by(|a, b| {
            let dy = (b.y - a.y).abs();
            if dy < 4.0 {
                a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal)
            } else {
                b.y.partial_cmp(&a.y).unwrap_or(std::cmp::Ordering::Equal)
            }
        });
        pages.push(blocks);
    }
    Ok(pages)
}

pub fn convert_pdf_to(pdf_path: &Path, format: &str, out_path: &Path) -> Result<String, String> {
    let pages = extract_pages_blocks(pdf_path)?;
    match format.to_lowercase().as_str() {
        "txt" => {
            let mut out = String::new();
            for (i, blocks) in pages.iter().enumerate() {
                if i > 0 {
                    out.push_str("\n\n--- Page ");
                    out.push_str(&(i + 1).to_string());
                    out.push_str(" ---\n\n");
                }
                for b in blocks {
                    if !b.text.trim().is_empty() {
                        out.push_str(b.text.trim());
                        out.push('\n');
                    }
                }
            }
            std::fs::write(out_path, out.as_bytes()).map_err(|e| format!("写入 TXT 失败: {e}"))?;
        }
        "md" | "markdown" => {
            let mut out = String::new();
            for (i, blocks) in pages.iter().enumerate() {
                out.push_str(&format!("## 第 {} 页\n\n", i + 1));
                for b in blocks {
                    if !b.text.trim().is_empty() {
                        out.push_str(b.text.trim());
                        out.push_str("\n\n");
                    }
                }
            }
            std::fs::write(out_path, out.as_bytes()).map_err(|e| format!("写入 Markdown 失败: {e}"))?;
        }
        "docx" => {
            let mut body = String::new();
            for (i, blocks) in pages.iter().enumerate() {
                if i > 0 {
                    body.push_str("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>");
                }
                for b in blocks {
                    let t = b.text.trim();
                    if !t.is_empty() {
                        body.push_str("<w:p><w:r><w:t xml:space=\"preserve\">");
                        body.push_str(&xml_escape(t));
                        body.push_str("</w:t></w:r></w:p>");
                    }
                }
            }
            if body.is_empty() {
                body.push_str("<w:p><w:r><w:t></w:t></w:r></w:p>");
            }
            let doc_xml = format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
                <w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">\
                <w:body>{body}<w:sectPr/></w:body></w:document>"
            );
            let content_types = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
                <Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
                <Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
                <Default Extension=\"xml\" ContentType=\"application/xml\"/>\
                <Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>\
                </Types>";
            let rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
                <Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
                <Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/>\
                </Relationships>";

            write_zip(
                out_path,
                &[
                    ZipEntry { name: "[Content_Types].xml".into(), data: content_types.as_bytes().to_vec() },
                    ZipEntry { name: "_rels/.rels".into(), data: rels.as_bytes().to_vec() },
                    ZipEntry { name: "word/document.xml".into(), data: doc_xml.as_bytes().to_vec() },
                ],
            )?;
        }
        "xlsx" => {
            let mut rows_xml = String::new();
            let mut row_idx = 1usize;
            for (p_idx, blocks) in pages.iter().enumerate() {
                rows_xml.push_str(&format!(
                    "<row r=\"{row_idx}\"><c r=\"A{row_idx}\" t=\"inlineStr\"><is><t>Page {}</t></is></c></row>",
                    p_idx + 1
                ));
                row_idx += 1;
                for b in blocks {
                    let t = b.text.trim();
                    if t.is_empty() {
                        continue;
                    }
                    rows_xml.push_str(&format!(
                        "<row r=\"{row_idx}\"><c r=\"A{row_idx}\" t=\"inlineStr\"><is><t>{}</t></is></c></row>",
                        xml_escape(t)
                    ));
                    row_idx += 1;
                }
            }
            let sheet_xml = format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
                <worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">\
                <sheetData>{rows_xml}</sheetData></worksheet>"
            );
            let workbook_xml = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
                <workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">\
                <sheets><sheet name=\"PDF Content\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>";
            let wb_rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
                <Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
                <Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/>\
                </Relationships>";
            let content_types = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
                <Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
                <Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
                <Default Extension=\"xml\" ContentType=\"application/xml\"/>\
                <Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>\
                <Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>\
                </Types>";
            let rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
                <Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
                <Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>\
                </Relationships>";

            write_zip(
                out_path,
                &[
                    ZipEntry { name: "[Content_Types].xml".into(), data: content_types.as_bytes().to_vec() },
                    ZipEntry { name: "_rels/.rels".into(), data: rels.as_bytes().to_vec() },
                    ZipEntry { name: "xl/workbook.xml".into(), data: workbook_xml.as_bytes().to_vec() },
                    ZipEntry { name: "xl/_rels/workbook.xml.rels".into(), data: wb_rels.as_bytes().to_vec() },
                    ZipEntry { name: "xl/worksheets/sheet1.xml".into(), data: sheet_xml.as_bytes().to_vec() },
                ],
            )?;
        }
        other => return Err(format!("不支持的导出格式: {other}")),
    }
    Ok(out_path.to_string_lossy().into_owned())
}

/// 从 DOCX ZIP 中提取 word/document.xml 文本（纯 Rust 最小解压）
fn extract_text_from_docx(docx_path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(docx_path).map_err(|e| format!("读取 DOCX 失败: {e}"))?;
    let mut i = 0usize;
    let mut doc_xml = String::new();
    while i + 30 < bytes.len() {
        if bytes[i..i + 4] == [0x50, 0x4b, 0x03, 0x04] {
            let method = u16::from_le_bytes([bytes[i + 8], bytes[i + 9]]);
            let comp_size = u32::from_le_bytes([bytes[i + 18], bytes[i + 19], bytes[i + 20], bytes[i + 21]]) as usize;
            let name_len = u16::from_le_bytes([bytes[i + 26], bytes[i + 27]]) as usize;
            let extra_len = u16::from_le_bytes([bytes[i + 28], bytes[i + 29]]) as usize;
            let name_start = i + 30;
            let data_start = name_start + name_len + extra_len;
            if data_start + comp_size <= bytes.len() {
                let name = String::from_utf8_lossy(&bytes[name_start..name_start + name_len]);
                if name == "word/document.xml" {
                    let slice = &bytes[data_start..data_start + comp_size];
                    if method == 0 {
                        doc_xml = String::from_utf8_lossy(slice).into_owned();
                    } else if method == 8 {
                        let mut dec = flate2::read::DeflateDecoder::new(slice);
                        let _ = dec.read_to_string(&mut doc_xml);
                    }
                    break;
                }
                i = data_start + comp_size;
                continue;
            }
        }
        i += 1;
    }
    if doc_xml.is_empty() {
        return Err("未能从 DOCX 解析出 word/document.xml".into());
    }
    let with_breaks = doc_xml.replace("</w:p>", "\n");
    let mut out = String::new();
    let mut in_tag = false;
    for ch in with_breaks.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    Ok(out
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'"))
}

pub fn convert_to_pdf(input_path: &Path, out_pdf: &Path) -> Result<String, String> {
    let ext = input_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    let text = if ext == "docx" {
        extract_text_from_docx(input_path)?
    } else {
        std::fs::read_to_string(input_path).map_err(|e| format!("读取源文件失败: {e}"))?
    };

    // 写入标准空白单页 PDF（精确计算 xref 偏移量），再通过 NativeDocument 逐行写入文本
    let o1 = "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n";
    let o2 = "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n";
    let o3 = "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n";
    let header = "%PDF-1.4\n";
    let off1 = header.len();
    let off2 = off1 + o1.len();
    let off3 = off2 + o2.len();
    let xref_off = off3 + o3.len();
    let blank_pdf = format!(
        "{header}{o1}{o2}{o3}xref\n0 4\n0000000000 65535 f \n{off1:010} 00000 n \n{off2:010} 00000 n \n{off3:010} 00000 n \ntrailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n{xref_off}\n%%EOF\n"
    );
    std::fs::write(out_pdf, blank_pdf.as_bytes()).map_err(|e| format!("初始化目标 PDF 失败: {e}"))?;

    let doc = NativeDocument::open(out_pdf)?;
    let mut page_idx = 0i32;
    let mut y = 780.0f32;
    let c_font = std::ffi::CString::new("msyh").unwrap();
    let c_color = std::ffi::CString::new("#111111").unwrap();

    for raw_line in text.lines() {
        let line = raw_line.trim_end();
        if line.is_empty() {
            y -= 16.0;
            if y < 56.0 {
                page_idx += 1;
                unsafe { pdf_core_sys::pdf_insert_blank_page_native(doc.as_ptr(), page_idx, 595.0, 842.0) };
                y = 780.0;
            }
            continue;
        }
        if y < 56.0 {
            page_idx += 1;
            unsafe { pdf_core_sys::pdf_insert_blank_page_native(doc.as_ptr(), page_idx, 595.0, 842.0) };
            y = 780.0;
        }
        if let Ok(c_txt) = std::ffi::CString::new(line) {
            unsafe {
                pdf_core_sys::pdf_replace_text_by_rect(
                    doc.as_ptr(),
                    page_idx,
                    48.0,
                    y,
                    500.0,
                    18.0,
                    11.0,
                    c_font.as_ptr(),
                    c_color.as_ptr(),
                    0,
                    0,
                    0,
                    c_txt.as_ptr(),
                );
            }
        }
        y -= 18.0;
    }

    doc.save_incremental(out_pdf)?;
    Ok(out_pdf.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_native_json_ink_note_render_and_converter() {
        let tmp = std::env::temp_dir().join("pdf_studio_v030_test");
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();

        let src_txt = tmp.join("hello.txt");
        std::fs::write(&src_txt, "Hello PDF Studio 0.3.0\nSecond Line 中文测试").unwrap();

        let pdf_path = tmp.join("out.pdf");
        convert_to_pdf(&src_txt, &pdf_path).unwrap();
        assert!(pdf_path.exists());

        // Test all 5 annotation ops via nlohmann::json in C++ engine
        let doc = NativeDocument::open(&pdf_path).unwrap();
        let cmds = serde_json::json!({
            "commands": [
                { "op": "highlight", "page": 1, "rect": [50, 700, 200, 720], "color": [1.0, 0.84, 0.2] },
                { "op": "underline", "page": 1, "rect": [50, 680, 200, 695], "color": [0.2, 0.5, 1.0] },
                { "op": "square", "page": 1, "rect": [50, 600, 150, 650], "color": [0.9, 0.2, 0.2] },
                { "op": "text", "page": 1, "rect": [220, 700, 240, 720], "color": [1.0, 0.85, 0.0], "contents": "Real Note Content" },
                { "op": "ink", "page": 1, "rect": [60, 500, 160, 560], "color": [0.1, 0.7, 0.3], "inkList": [[[60.0, 500.0], [110.0, 540.0], [160.0, 560.0]]] }
            ]
        })
        .to_string();
        doc.apply_commands(&cmds).unwrap();
        doc.save_incremental(&pdf_path).unwrap();

        // Reload and verify InkList + Text Contents roundtrip
        let reloaded = NativeDocument::open(&pdf_path).unwrap();
        let c_json = unsafe { pdf_core_sys::pdf_get_annotations_json(reloaded.as_ptr(), 0) };
        let annots_str = unsafe { std::ffi::CStr::from_ptr(c_json) }.to_string_lossy().into_owned();
        unsafe { pdf_core_sys::pdf_free_string(c_json) };
        let annots: serde_json::Value = serde_json::from_str(&annots_str).unwrap();
        let arr = annots.as_array().unwrap();
        assert_eq!(arr.len(), 5, "Expected 5 annotations, got {annots_str}");
        assert!(arr.iter().any(|a| a["subtype"] == "Text" && a["contents"] == "Real Note Content"));
        assert!(arr.iter().any(|a| a["subtype"] == "Ink" && a["inkList"][0].as_array().unwrap().len() == 3));

        // Verify native tile rendering (pdf:// backend)
        let bytes = std::fs::read(&pdf_path).unwrap();
        let mem_doc = NativeDocument::open_memory(&bytes).unwrap();
        let png = mem_doc.render_tile_png(1, 1.5, 1.0, 256, 0, 0).unwrap();
        assert_eq!(&png[0..8], b"\x89PNG\r\n\x1a\n");

        // Verify DOCX / XLSX / MD conversion
        let docx = tmp.join("out.docx");
        let xlsx = tmp.join("out.xlsx");
        let md = tmp.join("out.md");
        convert_pdf_to(&pdf_path, "docx", &docx).unwrap();
        convert_pdf_to(&pdf_path, "xlsx", &xlsx).unwrap();
        convert_pdf_to(&pdf_path, "md", &md).unwrap();
        assert!(std::fs::metadata(&docx).unwrap().len() > 200);
        assert!(std::fs::metadata(&xlsx).unwrap().len() > 200);
        let md_str = std::fs::read_to_string(&md).unwrap();
        assert!(
            md_str.contains("PDFStudio0.3.0") && md_str.contains("中文测试"),
            "md_str was: {md_str:?}"
        );

        // Verify DOCX -> PDF roundtrip
        let roundtrip_pdf = tmp.join("from_docx.pdf");
        convert_to_pdf(&docx, &roundtrip_pdf).unwrap();
        assert!(std::fs::metadata(&roundtrip_pdf).unwrap().len() > 300);

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
