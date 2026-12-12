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

mod engine;
mod ocr;

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::process::Command as StdCommand;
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
fn pick_save_pdf(app: tauri::AppHandle, default_name: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let path = app
        .dialog()
        .file()
        .add_filter("PDF 文档", &["pdf"])
        .set_file_name(&default_name)
        .blocking_save_file();
    Ok(path.map(|p| p.to_string()))
}

/// 启动 PDF sidecar HTTP 服务（若尚未运行）。
/// Phase 2 临时后端；未来切 C++ 引擎后移除。
fn start_pdf_sidecar() {
    // 探测服务是否已运行
    if let Ok(out) = StdCommand::new("python")
        .args(["-c", "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8765/health', timeout=1).status)"])
        .output()
    {
        if out.status.success() && String::from_utf8_lossy(&out.stdout).trim() == "200" {
            eprintln!("[sidecar] 已在运行");
            return;
        }
    }

    // 脚本路径：打包后从 exe 所在目录向上找项目根
    let script = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../sidecars/pdf-worker/pdf_server.py");
    if !script.exists() {
        eprintln!("[sidecar] 未找到脚本: {:?}（批注功能不可用）", script);
        return;
    }
    match StdCommand::new("python")
        .arg(&script)
        .args(["--port", "8765"])
        .spawn()
    {
        Ok(child) => eprintln!("[sidecar] 已启动 pid={}", child.id()),
        Err(e) => eprintln!("[sidecar] 启动失败: {e}"),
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
fn native_ocr_png(png_base64: String) -> Result<Vec<ocr::OcrLineBox>, String> {
    ocr::recognize_png_base64(&png_base64)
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
        // pdf:// 自定义协议骨架。
        // Phase 2 接入原生引擎后，按 docId/page/tile/z 路由到 pdf-engine 渲染线程池，
        // 直接返回 PNG/JPEG 二进制，避免 Base64 33% 膨胀（方案 3.1）。
        .register_uri_scheme_protocol("pdf", |_app, _request| {
            #[cfg(debug_assertions)]
            eprintln!("[pdf://] {}", _request.uri());

            tauri::http::Response::builder()
                .status(404)
                .header("Content-Type", "text/plain; charset=utf-8")
                .body(b"PDF Studio tile protocol - active in native engine phase".to_vec())
                .expect("构造响应失败")
        })
        .invoke_handler(tauri::generate_handler![
            open_document, close_document, pick_pdf, pick_multiple_pdfs, pick_save_pdf,
            save_incremental, engine_version,
            native_extract_text, native_set_text, native_replace_text_rect, native_ocr_png,
            native_merge_pdfs, native_split_pdf, native_add_watermark,
            native_add_comment, native_add_signature, native_get_form_fields, native_set_form_field,
            read_pdf_bytes
        ])
        .run(tauri::generate_context!())
        .expect("PDF Studio 启动失败");
}
