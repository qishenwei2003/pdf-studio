//! PDF Studio 应用宿主层 (Tauri 2.0)
//!
//! 职责：
//! - 文档会话与生命周期管理
//! - pdf:// 自定义协议（瓦片二进制流零拷贝传输的契约骨架）
//! - Tauri Commands：文件打开、文档字节读取
//! - Undo/Redo 命令栈与 WAL（Phase 2 接入）
//!
//! Phase 1 渲染后端是 PDF.js（前端），Rust 宿主只负责文件 I/O 与窗口。
//! 未来 NativeBackend 接入时，这里的命令会转发到 C ABI pdf-engine。

mod converter;
mod engine;
mod ocr;

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::State;

/// 文档会话
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentInfo {
    pub doc_id: String,
    pub name: String,
    pub size: u64,
}

#[derive(Default)]
struct AppState {
    /// docId -> 文档原始字节（Phase 1：前端 PDF.js 需要 ArrayBuffer）
    documents: Mutex<HashMap<String, Vec<u8>>>,
    next_id: Mutex<u64>,
}

/// 从路径打开文档，返回 base64 字节流与会话信息。
///
/// 走 IPC 而非自定义协议读取整文件：Phase 1 PDF.js 需要 Uint8Array。
/// Phase 2 切原生引擎后，改为 Rust 侧持有 PDFium 文档句柄，只回传瓦片。
#[tauri::command]
fn open_document(path: String, state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let p = PathBuf::from(&path);
    let bytes = fs::read(&p).map_err(|e| format!("读取文件失败: {e}"))?;
    if bytes.len() < 5 || &bytes[0..5] != b"%PDF-" {
        return Err("不是有效的 PDF 文件（缺少 %PDF- 头）".into());
    }

    let mut id_guard = state.next_id.lock().map_err(|e| e.to_string())?;
    let id = format!("doc-{}", *id_guard);
    *id_guard += 1;
    drop(id_guard);

    let name = p
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名.pdf")
        .to_string();
    let info = DocumentInfo {
        doc_id: id.clone(),
        name,
        size: bytes.len() as u64,
    };

    let mut docs = state.documents.lock().map_err(|e| e.to_string())?;
    docs.insert(id, bytes.clone());

    Ok(serde_json::json!({
        "docId": info.doc_id,
        "name": info.name,
        "size": info.size,
        "data": base64::engine::general_purpose::STANDARD.encode(&bytes),
    }))
}

/// 关闭文档，释放 Rust 侧持有的字节。
#[tauri::command]
fn close_document(doc_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut docs = state.documents.lock().map_err(|e| e.to_string())?;
    docs.remove(&doc_id);
    Ok(())
}

/// 原生增量保存：应用批注并增量写回，保留数字签名。
/// 前端传源路径、目标路径和批注命令 JSON。
#[tauri::command]
fn save_incremental(
    source: String,
    output: String,
    commands_json: String,
) -> Result<engine::IncrementalSaveResult, String> {
    engine::incremental_save_with_annotations(
        std::path::Path::new(&source),
        std::path::Path::new(&output),
        &commands_json,
    )
}

/// 查询原生引擎版本
#[tauri::command]
fn engine_version() -> String {
    engine::engine_version()
}

/// 原生文件对话框（前端可选用，绕过浏览器 input 限制）。
#[tauri::command]
fn pick_pdf(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let path = app
        .dialog()
        .file()
        .add_filter("PDF 文档", &["pdf"])
        .blocking_pick_file();
    Ok(path.map(|p| p.to_string()))
}

#[tauri::command]
fn pick_multiple_pdfs(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let paths = app
        .dialog()
        .file()
        .add_filter("PDF 文档", &["pdf"])
        .blocking_pick_files();
    Ok(paths
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.to_string())
        .collect())
}

#[tauri::command]
fn pick_save_pdf(app: tauri::AppHandle, default_name: Option<String>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let fname = default_name.unwrap_or_else(|| "output.pdf".to_string());
    let path = app
        .dialog()
        .file()
        .add_filter("PDF 文档", &["pdf"])
        .set_file_name(&fname)
        .blocking_save_file();
    Ok(path.map(|p| p.to_string()))
}

#[tauri::command]
fn pick_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    #[cfg(not(target_os = "android"))]
    {
        use tauri_plugin_dialog::DialogExt;
        let path = app.dialog().file().blocking_pick_folder();
        return Ok(path.map(|p| p.to_string()));
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        return Ok(app
            .path()
            .download_dir()
            .or_else(|_| app.path().app_data_dir())
            .ok()
            .map(|p| p.to_string_lossy().into_owned()));
    }
}

#[tauri::command]
fn native_extract_text(path: String, page: i32) -> Result<String, String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let c_json = unsafe { pdf_core_sys::pdf_extract_text_objects(doc.as_ptr(), page - 1) };
    if c_json.is_null() {
        return Ok("[]".to_string());
    }
    let s = unsafe { std::ffi::CStr::from_ptr(c_json) }.to_string_lossy().into_owned();
    unsafe { pdf_core_sys::pdf_free_string(c_json) };
    Ok(s)
}

#[tauri::command]
fn native_set_text(path: String, page: i32, obj_index: i32, text: String) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let c_text = std::ffi::CString::new(text).map_err(|e| e.to_string())?;
    let rc = unsafe { pdf_core_sys::pdf_set_text_object(doc.as_ptr(), page - 1, obj_index, c_text.as_ptr()) };
    if rc != 0 {
        return Err(format!("pdf_set_text_object failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_replace_text_rect(
    path: String,
    page: i32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    font_size: f32,
    font_name: Option<String>,
    color: Option<String>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    text: String,
) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let c_text = std::ffi::CString::new(text).map_err(|e| e.to_string())?;
    let c_font = std::ffi::CString::new(font_name.unwrap_or_else(|| "auto".to_string()))
        .map_err(|e| e.to_string())?;
    let c_color = std::ffi::CString::new(color.unwrap_or_else(|| "#000000".to_string()))
        .map_err(|e| e.to_string())?;
    let rc = unsafe {
        pdf_core_sys::pdf_replace_text_by_rect(
            doc.as_ptr(),
            page - 1,
            x,
            y,
            w,
            h,
            font_size,
            c_font.as_ptr(),
            c_color.as_ptr(),
            if bold.unwrap_or(false) { 1 } else { 0 },
            if italic.unwrap_or(false) { 1 } else { 0 },
            if underline.unwrap_or(false) { 1 } else { 0 },
            c_text.as_ptr(),
        )
    };
    if rc != 0 {
        return Err(format!("pdf_replace_text_by_rect failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_merge_pdfs(paths: Vec<String>, output: String) -> Result<(), String> {
    let joined = paths.join("|");
    let c_joined = std::ffi::CString::new(joined).map_err(|e| e.to_string())?;
    let c_out = std::ffi::CString::new(output).map_err(|e| e.to_string())?;
    let rc = unsafe { pdf_core_sys::pdf_merge_files(c_joined.as_ptr(), c_out.as_ptr()) };
    if rc != 0 {
        return Err(format!("pdf_merge_files failed: {}", rc));
    }
    Ok(())
}

#[tauri::command]
fn native_split_pdf(path: String, start_page: i32, end_page: i32, output: String) -> Result<(), String> {
    let c_in = std::ffi::CString::new(path).map_err(|e| e.to_string())?;
    let c_out = std::ffi::CString::new(output).map_err(|e| e.to_string())?;
    let rc = unsafe { pdf_core_sys::pdf_split_file(c_in.as_ptr(), start_page, end_page, c_out.as_ptr()) };
    if rc != 0 {
        return Err(format!("pdf_split_file failed: {}", rc));
    }
    Ok(())
}

#[tauri::command]
fn native_add_watermark(
    path: String,
    text: String,
    color: Option<String>,
    opacity: f32,
    font_size: Option<f32>,
    font_name: Option<String>,
    density: Option<i32>,
) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let c_text = std::ffi::CString::new(text).map_err(|e| e.to_string())?;
    let c_color = std::ffi::CString::new(color.unwrap_or_else(|| "#b41e1e".to_string()))
        .map_err(|e| e.to_string())?;
    let c_font = std::ffi::CString::new(font_name.unwrap_or_else(|| "simhei".to_string()))
        .map_err(|e| e.to_string())?;
    let rc = unsafe {
        pdf_core_sys::pdf_add_watermark(
            doc.as_ptr(),
            c_text.as_ptr(),
            c_color.as_ptr(),
            opacity,
            font_size.unwrap_or(36.0),
            c_font.as_ptr(),
            density.unwrap_or(1),
        )
    };
    if rc != 0 {
        return Err(format!("pdf_add_watermark failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_add_comment(path: String, page: i32, x: f32, y: f32, text: String) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let c_text = std::ffi::CString::new(text).map_err(|e| e.to_string())?;
    let rc = unsafe { pdf_core_sys::pdf_add_comment_annot(doc.as_ptr(), page - 1, x, y, c_text.as_ptr()) };
    if rc != 0 {
        return Err(format!("pdf_add_comment_annot failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_add_signature(path: String, page: i32, x: f32, y: f32, signer: String) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let c_signer = std::ffi::CString::new(signer).map_err(|e| e.to_string())?;
    let rc = unsafe { pdf_core_sys::pdf_add_signature_stamp(doc.as_ptr(), page - 1, x, y, c_signer.as_ptr()) };
    if rc != 0 {
        return Err(format!("pdf_add_signature_stamp failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_get_form_fields(path: String) -> Result<String, String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let c_json = unsafe { pdf_core_sys::pdf_get_form_fields_json(doc.as_ptr()) };
    if c_json.is_null() {
        return Ok("[]".to_string());
    }
    let s = unsafe { std::ffi::CStr::from_ptr(c_json) }.to_string_lossy().into_owned();
    unsafe { pdf_core_sys::pdf_free_string(c_json) };
    Ok(s)
}

#[tauri::command]
fn native_set_form_field(path: String, page: i32, name: String, value: String) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let c_name = std::ffi::CString::new(name).map_err(|e| e.to_string())?;
    let c_val = std::ffi::CString::new(value).map_err(|e| e.to_string())?;
    let rc = unsafe { pdf_core_sys::pdf_set_form_field_value(doc.as_ptr(), page - 1, c_name.as_ptr(), c_val.as_ptr()) };
    if rc != 0 {
        return Err(format!("pdf_set_form_field_value failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_insert_image(
    path: String,
    page: i32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    png_base64: String,
) -> Result<(), String> {
    use base64::Engine;
    let png_bytes = base64::engine::general_purpose::STANDARD
        .decode(&png_base64)
        .map_err(|e| format!("Base64 decode failed: {}", e))?;
    let img = image::load_from_memory_with_format(&png_bytes, image::ImageFormat::Png)
        .map_err(|e| format!("PNG decode failed: {}", e))?;
    let rgba = img.to_rgba8();
    let (iw, ih) = rgba.dimensions();

    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let rc = unsafe {
        pdf_core_sys::pdf_insert_image_rgba(
            doc.as_ptr(),
            page - 1,
            x,
            y,
            w,
            h,
            rgba.as_raw().as_ptr(),
            iw as i32,
            ih as i32,
        )
    };
    if rc != 0 {
        return Err(format!("pdf_insert_image_rgba failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_redact_rect(path: String, page: i32, x: f32, y: f32, w: f32, h: f32) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let rc = unsafe { pdf_core_sys::pdf_redact_rect(doc.as_ptr(), page - 1, x, y, w, h) };
    if rc != 0 {
        return Err(format!("pdf_redact_rect failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_rotate_page(path: String, page: i32, delta_deg: i32) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let rc = unsafe { pdf_core_sys::pdf_rotate_page_native(doc.as_ptr(), page - 1, delta_deg) };
    if rc != 0 {
        return Err(format!("pdf_rotate_page_native failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_delete_page(path: String, page: i32) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let rc = unsafe { pdf_core_sys::pdf_delete_page_native(doc.as_ptr(), page - 1) };
    if rc != 0 {
        return Err(format!("pdf_delete_page_native failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_insert_blank_page(path: String, page: i32, width: f32, height: f32) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let rc = unsafe { pdf_core_sys::pdf_insert_blank_page_native(doc.as_ptr(), page - 1, width, height) };
    if rc != 0 {
        return Err(format!("pdf_insert_blank_page_native failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_reorder_pages(path: String, order_csv: String, output: Option<String>) -> Result<(), String> {
    let out_path = output.unwrap_or_else(|| path.clone());
    let c_in = std::ffi::CString::new(path).map_err(|e| e.to_string())?;
    let c_ord = std::ffi::CString::new(order_csv).map_err(|e| e.to_string())?;
    let c_out = std::ffi::CString::new(out_path).map_err(|e| e.to_string())?;
    let rc = unsafe { pdf_core_sys::pdf_reorder_pages_native(c_in.as_ptr(), c_ord.as_ptr(), c_out.as_ptr()) };
    if rc != 0 {
        return Err(format!("pdf_reorder_pages_native failed: {}", rc));
    }
    Ok(())
}

#[tauri::command]
fn native_encrypt_pdf(path: String, output: String, user_pw: String, owner_pw: String) -> Result<(), String> {
    let c_in = std::ffi::CString::new(path).map_err(|e| e.to_string())?;
    let c_out = std::ffi::CString::new(output).map_err(|e| e.to_string())?;
    let c_upw = std::ffi::CString::new(user_pw).map_err(|e| e.to_string())?;
    let c_opw = std::ffi::CString::new(owner_pw).map_err(|e| e.to_string())?;
    let rc = unsafe {
        pdf_core_sys::pdf_encrypt_save(c_in.as_ptr(), c_out.as_ptr(), c_upw.as_ptr(), c_opw.as_ptr())
    };
    if rc != 0 {
        return Err(format!("pdf_encrypt_save failed: {}", rc));
    }
    Ok(())
}

#[tauri::command]
fn native_save_png_bytes(output_path: String, png_base64: String) -> Result<(), String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&png_base64)
        .map_err(|e| format!("Base64 decode failed: {}", e))?;
    std::fs::write(&output_path, bytes).map_err(|e| format!("写入 PNG 失败: {}", e))
}

#[tauri::command]
fn native_ocr_png(png_base64: String) -> Result<Vec<ocr::OcrLineBox>, String> {
    ocr::recognize_png_base64(&png_base64)
}

#[tauri::command]
fn native_get_annotations(path: String, page: i32) -> Result<String, String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let c_json = unsafe { pdf_core_sys::pdf_get_annotations_json(doc.as_ptr(), page - 1) };
    if c_json.is_null() {
        return Ok("[]".to_string());
    }
    let s = unsafe { std::ffi::CStr::from_ptr(c_json) }.to_string_lossy().into_owned();
    unsafe { pdf_core_sys::pdf_free_string(c_json) };
    Ok(s)
}

#[tauri::command]
fn native_update_comment(path: String, page: i32, annot_index: i32, text: String) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let c_text = std::ffi::CString::new(text).map_err(|e| e.to_string())?;
    let rc = unsafe { pdf_core_sys::pdf_update_comment_annot(doc.as_ptr(), page - 1, annot_index, c_text.as_ptr()) };
    if rc != 0 {
        return Err(format!("pdf_update_comment_annot failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_remove_annot(path: String, page: i32, annot_index: i32) -> Result<(), String> {
    let doc = engine::NativeDocument::open(std::path::Path::new(&path))?;
    let rc = unsafe { pdf_core_sys::pdf_remove_annot_at(doc.as_ptr(), page - 1, annot_index) };
    if rc != 0 {
        return Err(format!("pdf_remove_annot_at failed: {}", rc));
    }
    doc.save_incremental(std::path::Path::new(&path))?;
    Ok(())
}

#[tauri::command]
fn native_convert_pdf(path: String, format: String, output: String) -> Result<String, String> {
    converter::convert_pdf_to(std::path::Path::new(&path), &format, std::path::Path::new(&output))
}

#[tauri::command]
fn native_office_to_pdf(input_path: String, output_path: String) -> Result<String, String> {
    converter::convert_to_pdf(std::path::Path::new(&input_path), std::path::Path::new(&output_path))
}

#[tauri::command]
fn pick_any_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let path = app
        .dialog()
        .file()
        .add_filter("文档文件", &["docx", "md", "txt"])
        .blocking_pick_file();
    Ok(path.map(|p| p.to_string()))
}

#[tauri::command]
fn read_pdf_bytes(path: String) -> Result<Vec<u8>, String> {
    std::fs::read(&path).map_err(|e| format!("读取 PDF 失败: {}", e))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .register_uri_scheme_protocol("pdf", |ctx, request| {
            use tauri::Manager;
            let uri_path = request.uri().path().trim_start_matches('/').to_string();
            let segs: Vec<&str> = uri_path.split('/').filter(|s| !s.is_empty()).collect();

            if segs.first().copied() == Some("health") {
                return tauri::http::Response::builder()
                    .status(200)
                    .header("Content-Type", "application/json; charset=utf-8")
                    .header("Access-Control-Allow-Origin", "*")
                    .body(br#"{"ok":true,"engine":"pdfium-native"}"#.to_vec())
                    .expect("构造响应失败");
            }

            // 支持 pdf://localhost/tile/{docId}/{page}/{scale}/{dpr}/{tileSize}/{tileX}/{tileY}
            // 以及 pdf://localhost/page/{docId}/{page}/{scale}/{dpr}
            let parsed = match segs.as_slice() {
                ["tile", doc_id, page, scale, dpr, tile_size, tile_x, tile_y] => Some((
                    *doc_id,
                    page.parse::<i32>().unwrap_or(1),
                    scale.parse::<f64>().unwrap_or(1.0),
                    dpr.parse::<f64>().unwrap_or(1.0),
                    tile_size.parse::<i32>().unwrap_or(512),
                    tile_x.parse::<i32>().unwrap_or(0),
                    tile_y.parse::<i32>().unwrap_or(0),
                )),
                ["page", doc_id, page, scale, dpr] => Some((
                    *doc_id,
                    page.parse::<i32>().unwrap_or(1),
                    scale.parse::<f64>().unwrap_or(1.0),
                    dpr.parse::<f64>().unwrap_or(1.0),
                    0,
                    0,
                    0,
                )),
                _ => None,
            };

            if let Some((doc_id, page, scale, dpr, tile_size, tile_x, tile_y)) = parsed {
                let state = ctx.app_handle().state::<AppState>();
                let maybe_bytes = state
                    .documents
                    .lock()
                    .ok()
                    .and_then(|map| map.get(doc_id).cloned());
                if let Some(bytes) = maybe_bytes {
                    if let Ok(doc) = engine::NativeDocument::open_memory(&bytes) {
                        if let Ok(png) = doc.render_tile_png(page, scale, dpr, tile_size, tile_x, tile_y) {
                            return tauri::http::Response::builder()
                                .status(200)
                                .header("Content-Type", "image/png")
                                .header("Cache-Control", "no-store")
                                .header("Access-Control-Allow-Origin", "*")
                                .body(png)
                                .expect("构造响应失败");
                        }
                    }
                }
            }

            tauri::http::Response::builder()
                .status(404)
                .header("Content-Type", "text/plain; charset=utf-8")
                .body(b"PDF tile not found".to_vec())
                .expect("构造响应失败")
        })
        .invoke_handler(tauri::generate_handler![
            open_document, close_document, pick_pdf, pick_multiple_pdfs, pick_save_pdf, pick_folder, pick_any_file,
            save_incremental, engine_version,
            native_extract_text, native_set_text, native_replace_text_rect, native_ocr_png,
            native_merge_pdfs, native_split_pdf, native_add_watermark,
            native_add_comment, native_add_signature, native_get_form_fields, native_set_form_field,
            native_insert_image, native_redact_rect, native_rotate_page, native_delete_page,
            native_insert_blank_page, native_reorder_pages, native_encrypt_pdf, native_save_png_bytes,
            native_get_annotations, native_update_comment, native_remove_annot,
            native_convert_pdf, native_office_to_pdf,
            read_pdf_bytes
        ])
        .run(tauri::generate_context!())
        .expect("PDF Studio 启动失败");
}
