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
    /// 从内存字节流打开文档（用于 pdf:// 原生瓦片渲染）
    pub fn open_memory(bytes: &[u8]) -> Result<Self, String> {
        init();
        let mut error = empty_error();
        let raw = unsafe {
            pdf_core_sys::pdf_document_open(bytes.as_ptr(), bytes.len(), ptr::null(), &mut error)
        };
        if raw.is_null() {
            let msg = take_error_message(&error);
            return Err(format!("打开内存文档失败: {msg}"));
        }
        Ok(Self { raw })
    }

    /// 渲染整页或瓦片并编码为 PNG 字节流
    pub fn render_tile_png(
        &self,
        page: i32,
        scale: f64,
        dpr: f64,
        tile_size: i32,
        tile_x: i32,
        tile_y: i32,
    ) -> Result<Vec<u8>, String> {
        use image::ImageEncoder;
        let req = pdf_core_sys::pdf_render_request_t {
            page,
            scale,
            dpr,
            tile_size,
            tile_x,
            tile_y,
        };
        let mut bmp = pdf_core_sys::pdf_bitmap_t {
            data: ptr::null_mut(),
            width: 0,
            height: 0,
            stride: 0,
        };
        let mut error = empty_error();
        let st = unsafe { pdf_core_sys::pdf_render(self.raw, &req, &mut bmp, &mut error) };
        if st != pdf_core_sys::pdf_status_t_PDF_OK || bmp.data.is_null() {
            let msg = take_error_message(&error);
            return Err(format!("渲染失败 (code={st}): {msg}"));
        }
        let w = bmp.width as u32;
        let h = bmp.height as u32;
        let total = (w as usize) * (h as usize) * 4;
        let bgra = unsafe { std::slice::from_raw_parts(bmp.data, total) };
        let mut rgba = vec![0u8; total];
        for (src, dst) in bgra.chunks_exact(4).zip(rgba.chunks_exact_mut(4)) {
            dst[0] = src[2];
            dst[1] = src[1];
            dst[2] = src[0];
            dst[3] = src[3];
        }
        unsafe { pdf_core_sys::pdf_free_bitmap(&mut bmp) };

        let mut png_bytes = Vec::new();
        let enc = image::codecs::png::PngEncoder::new(&mut png_bytes);
        enc.write_image(&rgba, w, h, image::ExtendedColorType::Rgba8)
            .map_err(|e| format!("PNG 编码失败: {e}"))?;
        Ok(png_bytes)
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
