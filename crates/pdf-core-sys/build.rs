use std::env;
use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-changed=../../native/pdf-engine/include/pdf_engine.h");

    let header = PathBuf::from("../../native/pdf-engine/include/pdf_engine.h");
    if !header.exists() {
        panic!("找不到 pdf_engine.h: {:?}", header);
    }

    let target = env::var("TARGET").unwrap_or_default();
    let is_android = target.contains("android");

    let mut builder = bindgen::Builder::default()
        .header(header.to_string_lossy())
        .parse_callbacks(Box::new(bindgen::CargoCallbacks::new()))
        .allowlist_function("pdf_.*")
        .allowlist_type("pdf_.*")
        .allowlist_var("PDF_.*");

    if is_android {
        builder = builder.clang_arg("--target=aarch64-linux-android24");
        if let Ok(ndk) = env::var("NDK_HOME") {
            let llvm_prebuilt = PathBuf::from(&ndk).join("toolchains/llvm/prebuilt/windows-x86_64");
            let sysroot = llvm_prebuilt.join("sysroot");
            if let Ok(entries) = std::fs::read_dir(llvm_prebuilt.join("lib/clang")) {
                for entry in entries.flatten() {
                    let inc = entry.path().join("include");
                    if inc.exists() {
                        builder = builder.clang_arg(format!("-isystem{}", inc.display()));
                    }
                }
            }
            let sys_inc = sysroot.join("usr/include");
            if sys_inc.exists() {
                builder = builder.clang_arg(format!("--sysroot={}", sysroot.display()));
                builder = builder.clang_arg(format!("-isystem{}", sys_inc.display()));
                builder = builder.clang_arg(format!("-isystem{}", sys_inc.join("aarch64-linux-android").display()));
            }
        }
    }

    let bindings = builder.generate().expect("bindgen 生成失败");
    let out = PathBuf::from(env::var("OUT_DIR").unwrap()).join("bindings.rs");
    bindings.write_to_file(out).expect("写入 bindings.rs 失败");

    if is_android {
        let lib_dir = PathBuf::from("../../native/pdf-engine/build-android-arm64")
            .canonicalize()
            .expect("缺少 build-android-arm64");
        println!("cargo:rustc-link-search=native={}", lib_dir.display());
        println!("cargo:rustc-link-lib=static=pdfengine");
        let pdfium_lib = PathBuf::from("../../third_party/pdfium-android/lib")
            .canonicalize()
            .expect("缺少 third_party/pdfium-android/lib");
        println!("cargo:rustc-link-search=native={}", pdfium_lib.display());
        println!("cargo:rustc-link-lib=dylib=pdfium");
        println!("cargo:rustc-link-lib=c++_shared");
    } else {
        let lib_dir = env::var("PDF_ENGINE_LIB_DIR").unwrap_or_else(|_| {
            PathBuf::from("../../native/pdf-engine/build-ninja")
                .canonicalize()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default()
        });
        if !lib_dir.is_empty() && PathBuf::from(&lib_dir).exists() {
            println!("cargo:rustc-link-search=native={}", lib_dir);
            println!("cargo:rustc-link-lib=static=pdfengine");
            let pdfium_lib = PathBuf::from("../../third_party/pdfium/lib");
            if pdfium_lib.exists() {
                println!("cargo:rustc-link-search=native={}", pdfium_lib.canonicalize().unwrap().display());
                println!("cargo:rustc-link-lib=dylib=pdfium");
            }
            let qpdf_lib = PathBuf::from("../../third_party/qpdf/qpdf-12.4.3-msvc64/lib");
            if qpdf_lib.exists() {
                println!("cargo:rustc-link-search=native={}", qpdf_lib.canonicalize().unwrap().display());
                println!("cargo:rustc-link-lib=dylib=qpdf");
            }
        }
    }
}
