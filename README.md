# PDF Studio

**工业级跨平台 PDF 编辑器 · Windows / Android**

![version](https://img.shields.io/badge/version-0.1.0-blue)
[![release](https://img.shields.io/github/v/release/qishenwei2003/pdf-studio)](https://github.com/qishenwei2003/pdf-studio/releases/latest)
![platform](https://img.shields.io/badge/platform-Windows%20%7C%20Android-6f42c1)
![stack](https://img.shields.io/badge/stack-React%2018%20%2B%20Tauri%202%20%2B%20Rust%20%2B%20C%2B%2B-0aa)
![license](https://img.shields.io/badge/license-MIT-green)

> 当前版本 **0.1.0**：Windows 安装包与 Android arm64 APK 均已打包并实测；
> 原生引擎（PDFium + QPDF）支持 **~13 ms 增量保存**，且保留原文件数字签名。

## 下载

| 平台 | 文件 | 大小 |
| --- | --- | --- |
| Windows x64 | [PDF-Studio-0.1.0-win-x64-setup.exe](https://github.com/qishenwei2003/pdf-studio/releases/download/v0.1.0/PDF-Studio-0.1.0-win-x64-setup.exe) | 22.4 MB |
| Android arm64 | [PDF-Studio-0.1.0-android-arm64.apk](https://github.com/qishenwei2003/pdf-studio/releases/download/v0.1.0/PDF-Studio-0.1.0-android-arm64.apk) | 69.8 MB |

更多版本见 [Releases](https://github.com/qishenwei2003/pdf-studio/releases)。

## 功能

### 阅读

| 能力 | 说明 |
| --- | --- |
| 多标签文档会话 | 每个文档独立维护滚动位置、缩放与页码 |
| 瓦片渲染 | 缩放 >150% 时按 512px 切瓦片，只请求视口内瓦片 |
| 虚拟滚动 | 仅挂载可见页 ±2 屏，500 页文档也不会创建 500 个 canvas |
| 512 MB LRU 瓦片缓存 | 按字节计量淘汰 |
| 渲染优先级队列 | 可见页优先，离屏任务可取消 |
| 大纲 / 全文搜索 | 目录跳转、命中高亮与定位 |
| 坐标系映射 | CSS px ↔ PDF pt ↔ 设备像素，预留 `/Rotate` |

### 批注与页面

- 6 种批注工具：高亮、下划线、画笔、矩形、便签、选择——写入**标准 PDF Annotation**
  （`/Highlight`、`/Underline`、`/Ink`、`/Square`、`/Text`），在 Acrobat / Chrome / Preview 中一致显示
- Undo / Redo 命令栈 + localStorage WAL（上限 1000 条）
- 页面旋转 90°、删除页
- 合并多个 PDF、拆分

### 编辑与专业工具

| 工具 | 能力 |
| --- | --- |
| 内容编辑 | 提取可编辑文本块、替换文本内容 |
| 表单 | 读取 / 填写 AcroForm 字段 |
| 水印 | 全页面斜向文字水印 |
| 注释 / 签名图章 | 添加批注、签名图章 |
| OCR | 本地 PaddleOCR（检测 + 识别，ONNX Runtime） |
| 格式互转 | PDF → DOCX / XLSX / PPTX（pdf2docx / pdfplumber / python-pptx）；Office → PDF（LibreOffice） |
| 加密 | 用户/所有者密码加密保存 |

### 原生引擎

- **增量保存**：`FPDF_SaveAsCopy(..., FPDF_INCREMENTAL)`，保留原文件字节前缀与数字签名，
  实测 20 页文档 13.01 ms（要求 < 50 ms）
- 批注由引擎直接写入 PDF Annotation 对象
- Rust 侧通过 `bindgen` 生成的稳定 C ABI 调用（`crates/pdf-core-sys`）
- MCP server（`tools/pdf-mcp-server.mjs`）把引擎 CLI 暴露给 Agent 工具链

### 桌面与打包

- Tauri 2 宿主：原生文件对话框、增量保存 Command、`pdf://` 协议骨架
- Windows：NSIS 安装包 + 免安装 exe
- Android：arm64 APK（已签名）
- 启动时自动拉起 Python sidecar（`127.0.0.1:8765`）

## 技术架构

```txt
UI (React 18 + TS + Vite)
  ├─ PdfBackend 接口（可替换渲染后端）
  │    ├─ PdfJsBackend   ← 当前：浏览器 / 桌面通用
  │    └─ NativeBackend  ← 原生瓦片渲染（预留）
  ├─ AnnotationLayer / CommandStack(+WAL)
  └─ bridge/pdfEditor.ts
       ├─ Tauri Command（原生增量保存，保留签名）
       └─ PDF sidecar HTTP :8765（pikepdf 全量写入，降级路径）
```

C++ 引擎（`native/pdf-engine`）基于 **PDFium**（渲染 / 增量写入）与 **QPDF**（结构编辑 / 校验），
通过 `pdf_engine.h` 暴露稳定 C ABI；Rust 侧用 bindgen 生成绑定。

## 快速开始

```bash
cd apps/desktop
npm install
npm run dev          # http://127.0.0.1:5173
```

打开后点「打开 PDF」，或用自带的 `public/sample.pdf`（20 页、带书签）测试。

生成测试 PDF：

```bash
python tools/gen_sample_pdf.py apps/desktop/public/sample.pdf
```

## 构建与打包

### Windows

```bash
cd apps/desktop
PATH="$HOME/.cargo/bin:$PATH" npm run tauri build
```

产物：

| 产物 | 路径 | 约 |
| --- | --- | --- |
| NSIS 安装包 | `src-tauri/target/release/bundle/nsis/PDF Studio_0.1.0_x64-setup.exe` | 22 MB |
| 免安装可执行文件 | `src-tauri/target/release/pdf-studio.exe` | 46 MB |

### Android

```bash
cd apps/desktop
PATH="$HOME/.cargo/bin:$PATH" npm run tauri android build
```

产物为 arm64 APK（release 签名），0.1.0 版本约 70 MB。

### 原生引擎（可选）

```bash
cmake -S native/pdf-engine -B native/pdf-engine/build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build native/pdf-engine/build
```

依赖（PDFium / QPDF 预编译包）的获取方式见
[`docs/DEPENDENCIES.md`](docs/DEPENDENCIES.md)，这些二进制不随仓库分发。

> 构建产物（`dist-release/`、`target/`、`node_modules/`）均已加入 `.gitignore`，不入库。

## 目录结构

```txt
pdf-studio/
├── apps/desktop/                 React 前端 + Tauri 宿主
│   ├── src/
│   │   ├── bridge/               PdfJsBackend / pdfEditor / tauri / ocr
│   │   ├── components/           Toolbar / TabBar / Sidebar / AnnotToolbar / ProToolsPanel / WatermarkModal
│   │   ├── store/                documentStore / commandStack / annotationStore
│   │   ├── viewer/               VirtualViewer / PageView / AnnotationLayer / TileScheduler
│   │   └── types/                PdfBackend 接口
│   └── src-tauri/                Rust 宿主（lib.rs / engine.rs / ocr.rs / tauri.conf.json）
├── crates/pdf-core-sys/          bindgen 生成的 C ABI 绑定
├── native/pdf-engine/            C++ 引擎（PDFium + QPDF）
│   ├── include/pdf_engine.h      稳定 C ABI
│   ├── src/pdf_engine.cpp        实现
│   └── tests/                    增量保存 / CLI 测试
├── sidecars/
│   ├── pdf-worker/               pikepdf 写入后端（HTTP :8765）
│   ├── ocr-worker/               OCR HTTP sidecar
│   └── sign-worker/              PKCS#7 签名
├── tools/                        工具链自检 / 测试 PDF 生成 / MCP server
└── docs/                         实施报告 / 依赖说明
```

## 文档

- [更新日志](CHANGELOG.md)：版本变更记录（0.1.0 起）
- [实施报告](docs/IMPLEMENTATION-REPORT.md)：工具链、Phase 1/2、原生引擎、验证数据与已知问题
- [依赖获取](docs/DEPENDENCIES.md)：PDFium / QPDF 预编译包与工具链版本
- [第三方许可](THIRD_PARTY_NOTICES.md)

## 已知限制

- 画笔笔迹重载：`/InkList` 写入正确，但前端重载只渲染外接矩形
- 便签内容暂为占位文本，未接输入框
- 页面重排 / 合并的 UI 交互未完成（sidecar 已有 `reorder_pages` / `merge` 命令）
- `pdf://` 协议目前返回 404，待原生瓦片渲染接入
- macOS 打包未做（需 macOS 环境）
- 引擎 JSON 解析为手写实现，目前只覆盖高亮类批注；生产环境应换 JSON 库并覆盖全部类型
- 批注存在 sidecar 与原生引擎双写，后续应统一到引擎

## 许可

源码采用 [MIT License](LICENSE)。随附的第三方组件与模型许可见
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
