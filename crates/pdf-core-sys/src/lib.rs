//! pdf-core-sys - pdf-engine C ABI 的 bindgen 绑定。
//!
//! 本 crate 只暴露原始 FFI。安全封装位于
//! apps/desktop/src-tauri/src/engine/ (Safe Rust Wrappers)。

#![allow(non_camel_case_types, non_upper_case_globals, non_snake_case, dead_code)]

include!(concat!(env!("OUT_DIR"), "/bindings.rs"));

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn abi_status_codes_are_stable() {
        assert_eq!(pdf_status_t_PDF_OK, 0);
        assert_eq!(pdf_status_t_PDF_ERR_PARSE, 3);
        assert_eq!(pdf_status_t_PDF_ERR_CANCELLED, 6);
    }
}
