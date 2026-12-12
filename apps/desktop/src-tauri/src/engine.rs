//! pdf-engine C ABI 的 Safe Rust 包装。
//!
//! 所有 unsafe FFI 调用集中在此模块，Tauri Commands 只接触安全接口。

use std::ffi::{CStr, CString};
use std::path::Path;
use std::ptr;

/// 增量保存结果
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncrementalSaveResult {
    pub path: String,
    pub engine: String,
}

/// 原生引擎文档句柄（RAII）
pub struct NativeDocument {
    raw: *mut pdf_core_sys::pdf_document_t,
}

impl NativeDocument {
    /// 从文件路径打开（增量保存要求从文件加载以保留原始字节）
    pub fn open(path: &Path) -> Result<Self, String> {
        let cpath = CString::new(path.to_string_lossy().as_bytes())
            .map_err(|e| format!("路径含 NUL: {e}"))?;
        let mut error = pdf_core_sys::pdf_error_t {
            code: pdf_core_sys::pdf_status_t_PDF_OK,
            message: ptr::null_mut(),
        };
        let raw = unsafe {
            pdf_core_sys::pdf_document_open_path(cpath.as_ptr(), ptr::null(), &mut error)
        };
        if raw.is_null() {
            let msg = take_error_message(&error);
            return Err(format!("打开原生文档失败: {msg}"));
        }
        Ok(Self { raw })
    }

    /// 应用 JSON 命令（加批注等）
    pub fn apply_commands(&self, json: &str) -> Result<(), String> {
        let cjson = CString::new(json).map_err(|e| format!("命令含 NUL: {e}"))?;
        let mut error = empty_error();
        let st = unsafe {
            pdf_core_sys::pdf_apply_command_json(self.raw, cjson.as_ptr(), &mut error)
        };
        check_status(st, &mut error, "应用批注命令")
    }

    /// 增量保存（保留数字签名）
    pub fn save_incremental(&self, output: &Path) -> Result<IncrementalSaveResult, String> {
        let cpath = CString::new(output.to_string_lossy().as_bytes())
            .map_err(|e| format!("路径含 NUL: {e}"))?;
        let mut error = empty_error();
        let st = unsafe {
            pdf_core_sys::pdf_save_incremental(self.raw, cpath.as_ptr(), &mut error)
        };
        check_status(st, &mut error, "增量保存")?;
        Ok(IncrementalSaveResult {
            path: output.to_string_lossy().to_string(),
            engine: engine_version(),
        })
    }
    pub fn as_ptr(&self) -> *mut pdf_core_sys::pdf_document_t {
        self.raw
    }
}

impl Drop for NativeDocument {
    fn drop(&mut self) {
        if !self.raw.is_null() {
            unsafe { pdf_core_sys::pdf_document_close(self.raw) };
            self.raw = ptr::null_mut();
        }
    }
}

// Send/Sync 安全：C++ 侧文档句柄有内部 mutex 保护
unsafe impl Send for NativeDocument {}
unsafe impl Sync for NativeDocument {}

pub fn engine_version() -> String {
    unsafe {
        let p = pdf_core_sys::pdf_engine_version();
        if p.is_null() { "unknown".into() } else { CStr::from_ptr(p).to_string_lossy().to_string() }
    }
}

pub fn init() {
    unsafe { pdf_core_sys::pdf_engine_init() };
}

fn empty_error() -> pdf_core_sys::pdf_error_t {
    pdf_core_sys::pdf_error_t {
        code: pdf_core_sys::pdf_status_t_PDF_OK,
        message: ptr::null_mut(),
    }
}

fn take_error_message(error: &pdf_core_sys::pdf_error_t) -> String {
    if error.message.is_null() {
        return format!("错误码 {}", error.code);
    }
    let s = unsafe { CStr::from_ptr(error.message) }.to_string_lossy().to_string();
    unsafe { pdf_core_sys::pdf_free_string(error.message) };
    s
}

fn check_status(st: pdf_core_sys::pdf_status_t, error: &mut pdf_core_sys::pdf_error_t, op: &str) -> Result<(), String> {
    if st == pdf_core_sys::pdf_status_t_PDF_OK {
        if !error.message.is_null() {
            unsafe { pdf_core_sys::pdf_free_string(error.message) };
            error.message = ptr::null_mut();
        }
        Ok(())
    } else {
        let msg = take_error_message(error);
        error.message = ptr::null_mut();
        Err(format!("{op}失败 (code={st}): {msg}"))
    }
}

/// 供 Tauri Command 调用：给指定 PDF 应用批注并增量保存。
pub fn incremental_save_with_annotations(
    source: &Path,
    output: &Path,
    commands_json: &str,
) -> Result<IncrementalSaveResult, String> {
    init();
    let doc = NativeDocument::open(source)?;
    if !commands_json.is_empty() && commands_json != "{}" {
        doc.apply_commands(commands_json)?;
    }
    doc.save_incremental(output)
}
