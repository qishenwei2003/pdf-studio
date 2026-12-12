# 依赖获取

仓库只包含源码与体积较小的必要二进制（`apps/desktop/src-tauri/pdfium.dll`、
`apps/desktop/src-tauri/models/`）。`third_party/` 与构建产物被 `.gitignore` 排除，
按下面步骤放到对应位置即可。

## 1. PDFium 预编译二进制

来源：[bblanchon/pdfium-binaries](https://github.com/bblanchon/pdfium-binaries)，
版本 `chromium/8206`（无 V8，符合"默认禁用 PDF 内嵌 JS"的安全要求）。

| 目录 | 内容 |
| --- | --- |
| `third_party/pdfium/` | Windows x64：`include/`、`lib/pdfium.dll.lib`、`bin/pdfium.dll` |
| `third_party/pdfium-android/` | Android arm64：`include/`、`lib/libpdfium.so` |

解压后应能看到 `third_party/pdfium/include/fpdfview.h` 与
`third_party/pdfium/lib/pdfium.dll.lib`。

## 2. QPDF 预编译包

来源：[QPDF 官方 release](https://github.com/qpdf/qpdf/releases)，
版本 `12.4.3` 的 `msvc64` 包，解压为：

```txt
third_party/qpdf/qpdf-12.4.3-msvc64/
  include/qpdf/qpdf.hh
  lib/qpdf.lib
  bin/qpdf.exe
```

## 3. 其余工具链

| 工具 | 版本（开发期） | 用途 |
| --- | --- | --- |
| Node.js | 20+ | 前端构建 |
| Rust (stable) + MSVC 工具链 | rustc 1.8x+ | Tauri / `pdf-core-sys` |
| CMake | 3.2x+ | 编译 `native/pdf-engine` |
| MSVC (VS 2022) | — | Windows 原生编译 |
| Python 3.11+ | — | sidecars（pikepdf、cryptography） |
| libclang | 18.x | bindgen 生成绑定 |

## 4. 前端依赖

```bash
cd apps/desktop
npm install
```

`node_modules/` 与 `dist/` 不随仓库分发。
