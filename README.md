# PDF Studio

**工业级跨平台 PDF 编辑器 · Windows / Android**

![version](https://img.shields.io/badge/version-0.3.0-blue)
[![release](https://img.shields.io/github/v/release/qishenwei2003/pdf-studio)](https://github.com/qishenwei2003/pdf-studio/releases/latest)
![platform](https://img.shields.io/badge/platform-Windows%20%7C%20Android-6f42c1)
![stack](https://img.shields.io/badge/stack-React%2018%20%2B%20Tauri%202%20%2B%20Rust%20%2B%20C%2B%2B-0aa)
![license](https://img.shields.io/badge/license-MIT-green)

> 当前版本 **0.3.0**：彻底移除 Python sidecar 与 LibreOffice 依赖，上线纯 Rust 文档格式互转、
> `pdf://` 原生瓦片渲染协议、`nlohmann/json` 全批注解析、`/InkList` 轨迹与便签编辑、以及 Android 手机端触控交互重排。

## 下载

| 平台 | 文件 | 大小 |
| --- | --- | --- |
| Windows x64（安装包） | [PDF-Studio-0.3.0-win-x64-setup.exe](https://github.com/qishenwei2003/pdf-studio/releases/download/v0.3.0/PDF-Studio-0.3.0-win-x64-setup.exe) | 24.5 MB |
| Windows x64（免安装绿色版） | [PDF-Studio-0.3.0-win-x64-portable.zip](https://github.com/qishenwei2003/pdf-studio/releases/download/v0.3.0/PDF-Studio-0.3.0-win-x64-portable.zip) | 39.0 MB |
| Android arm64 | [PDF-Studio-0.3.0-android-arm64.apk](https://github.com/qishenwei2003/pdf-studio/releases/download/v0.3.0/PDF-Studio-0.3.0-android-arm64.apk) | 72.9 MB |

更多版本见 [Releases](https://github.com/qishenwei2003/pdf-studio/releases)。

## 功能

### 界面与双端交互

- **桌面端**：5 标签 **Ribbon 功能区**（主页 / 编辑 / 批注 / 页面 / 保护与工具）+ 快速访问工具栏 + 4 标签**集成侧边栏**（缩略图 / 大纲 / 批注汇总 / 全文搜索）+ 底部状态栏
- **Android 手机端**：顶部精简栏 + 底部 5 键单手导航（阅读 / 编辑 / 批注 / 页面 / 工具）+ 滑出式横向子工具条、底部抽屉侧栏/弹窗、统一 `PointerEvent` 触控绘图与双指捏合缩放
- 暗色专业 / 浅色商业双主题，统一线性 SVG 图标库
- 文件拖放、最近文档卡片、非阻塞 Toast 提示
- 商业弹窗与抽屉：签名、页面组织器、AES-256 密码保护、PDF 拆分、格式互转、AcroForm 表单、水印实时预览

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
- **页面组织器**：缩略图拖拽重排、旋转 90°、删除页、插入 A4 空白页
- 多 PDF 合并、按范围拆分

### 编辑与专业工具

| 工具 | 能力 |
| --- | --- |
| 内容编辑 | 提取可编辑文本块、替换文本内容 |
| 表单 | 读取 / 填写 AcroForm 字段（抽屉式面板） |
| 水印 | 全页面文字水印，支持实时预览 |
| 注释 | 添加、读取、点击弹窗编辑及删除标准 `/Text` 便签内容 |
| 签名 | 手写 / 文字 / 上传透明图，原生永久嵌入（`native_insert_image`） |
| 密文涂黑 | 永久抹除底层对象（`native_redact_rect`） |
| OCR | 内置离线 ONNX PP-OCRv3（检测 + 识别，零外部服务） |
| 格式互转 | 纯 Rust OOXML + PDFium 原生互转：PDF ⇄ `.docx` / `.xlsx` / `.md` / `.txt`（零 Python / LibreOffice 依赖） |
| 加密 | **AES-256（QPDF R6）** 用户/所有者密码保护（Windows 桌面端） |
| 导出 | 页面高清 PNG 导出 |

### 原生引擎

- **增量保存**：`FPDF_SaveAsCopy(..., FPDF_INCREMENTAL)`，保留原文件字节前缀与数字签名，
  20 页文档实测 13.01 ms（要求 < 50 ms）
- **JSON 命令解析**：引擎换用 `nlohmann/json` v3.11.3，覆盖 `highlight`、`underline`、`ink`（含 `/InkList` 多段笔迹）、`square`、`text`（含 `/Contents`）全部 5 类批注
- **`pdf://` 原生瓦片渲染协议**：`pdf_render` 接入 PDFium 整页与瓦片裁剪渲染，通过 `pdf://localhost/tile/...` 返回 PNG 二进制流
- 原生页面操作：旋转 / 删除 / 插入空白页 / 重排
- 原生签名图片嵌入、密文涂黑、AES-256 加密、PNG 导出
- Rust 侧通过 `bindgen` 生成的稳定 C ABI 调用（`crates/pdf-core-sys`）
- MCP server（`tools/pdf-mcp-server.mjs`）把引擎能力暴露为 **12 个原生工具**

### 桌面与打包

- Tauri 2 宿主：原生文件对话框、增量保存、`pdf://` 原生瓦片协议、纯 Rust 文档格式转换与内嵌 ONNX OCR
- Windows：NSIS 安装包（中文安装向导，`installMode: both`）+ 免安装绿色便携包
- Android：arm64 APK（release 签名）

## 技术架构

```txt
UI (React 18 + TS + Vite)
  ├─ RibbonToolbar (桌面端) / MobileNav (手机端底部导航与抽屉)
  ├─ PdfBackend 接口（PdfJsBackend 通用前端渲染）
  ├─ AnnotationLayer (PointerEvent 触控 + /InkList 轨迹重载 + 便签弹窗编辑)
  ├─ CommandStack (+ localStorage WAL)
  └─ bridge/pdfEditor.ts & bridge/ocr.ts
       └─ 直连 Tauri 原生 Commands + pdf:// 原生瓦片协议（零 Python sidecar）
```

C++ 引擎（`native/pdf-engine`）基于 **PDFium**（渲染 / 增量写入）与 **QPDF**（结构编辑 / 加密 / 校验），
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
| NSIS 安装包 | `src-tauri/target/release/bundle/nsis/PDF Studio_0.3.0_x64-setup.exe` | 24.5 MB |
| 免安装可执行文件 | `src-tauri/target/release/pdf-studio.exe` | 47 MB |

### Android

```bash
cd apps/desktop
PATH="$HOME/.cargo/bin:$PATH" npm run tauri android build
```

产物为 arm64 APK（release 签名），0.3.0 版本约 72.9 MB。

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
│   │   ├── components/           RibbonToolbar / MobileNav / Sidebar / StatusBar / 各类弹窗
│   │   ├── store/                documentStore / commandStack / annotationStore
│   │   ├── viewer/               VirtualViewer / PageView / AnnotationLayer / TileScheduler
│   │   └── types/                PdfBackend 接口
│   └── src-tauri/                Rust 宿主（lib.rs / engine.rs / ocr.rs / converter.rs）
├── crates/pdf-core-sys/          bindgen 生成的 C ABI 绑定
├── native/pdf-engine/            C++ 引擎（PDFium + QPDF + nlohmann/json）
│   ├── include/pdf_engine.h      稳定 C ABI
│   ├── src/pdf_engine.cpp        实现
│   └── tests/                    增量保存 / CLI 测试
├── sidecars/
│   ├── pdf-worker/               pikepdf 写入后端（HTTP :8765，降级/转换）
│   ├── ocr-worker/               OCR HTTP sidecar（备选）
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

- macOS 打包未做（需 macOS 环境）
- Android 端未链接 QPDF 动态库，AES-256 加密仅在 Windows 桌面端可用
- `PDF ⇄ DOCX / XLSX` 为纯 Rust 轻量化结构提取转换，复杂排版/图表保留率有限

## 许可

源码采用 [MIT License](LICENSE)。随附的第三方组件与模型许可见
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
