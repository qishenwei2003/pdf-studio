# PDF Studio

**工业级跨平台 PDF 编辑器 · Windows / Android**

![version](https://img.shields.io/badge/version-0.2.0-blue)
[![release](https://img.shields.io/github/v/release/qishenwei2003/pdf-studio)](https://github.com/qishenwei2003/pdf-studio/releases/latest)
![platform](https://img.shields.io/badge/platform-Windows%20%7C%20Android-6f42c1)
![stack](https://img.shields.io/badge/stack-React%2018%20%2B%20Tauri%202%20%2B%20Rust%20%2B%20C%2B%2B-0aa)
![license](https://img.shields.io/badge/license-MIT-green)

> 当前版本 **0.2.0**：商业级界面重构（Ribbon / 集成侧边栏 / 双主题）、原生签名与密文涂黑、
> 页面组织器、AES-256 加密；核心能力走原生引擎，Windows 安装包与 Android arm64 APK 均已打包验证。

## 下载

| 平台 | 文件 | 大小 |
| --- | --- | --- |
| Windows x64 | [PDF-Studio-0.2.0-win-x64-setup.exe](https://github.com/qishenwei2003/pdf-studio/releases/download/v0.2.0/PDF-Studio-0.2.0-win-x64-setup.exe) | 24.4 MB |
| Android arm64 | [PDF-Studio-0.2.0-android-arm64.apk](https://github.com/qishenwei2003/pdf-studio/releases/download/v0.2.0/PDF-Studio-0.2.0-android-arm64.apk) | 72.6 MB |

更多版本见 [Releases](https://github.com/qishenwei2003/pdf-studio/releases)。

## 功能

### 界面

- 5 标签 **Ribbon 功能区**（主页 / 编辑 / 批注 / 页面 / 保护与工具）+ 快速访问工具栏
- 4 标签**集成侧边栏**（页面缩略图 / 文档大纲 / 批注汇总 / 全文搜索）+ 底部状态栏
- 暗色专业 / 浅色商业双主题，统一线性 SVG 图标库
- 文件拖放、最近文档卡片、非阻塞 Toast 提示
- 商业弹窗与抽屉：签名、页面组织器、AES-256 密码保护、PDF 拆分、AcroForm 表单、水印实时预览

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
| 注释 | 添加批注 |
| 签名 | 手写 / 文字 / 上传透明图，原生永久嵌入（`native_insert_image`） |
| 密文涂黑 | 永久抹除底层对象（`native_redact_rect`） |
| OCR | 本地 PaddleOCR（检测 + 识别，ONNX Runtime） |
| 格式互转 | PDF → DOCX / XLSX / PPTX；Office → PDF（LibreOffice） |
| 加密 | **AES-256（QPDF R6）** 用户/所有者密码保护 |
| 导出 | 页面高清 PNG 导出 |

### 原生引擎

- **增量保存**：`FPDF_SaveAsCopy(..., FPDF_INCREMENTAL)`，保留原文件字节前缀与数字签名，
  20 页文档实测 13.01 ms（要求 < 50 ms）
- 原生页面操作：旋转 / 删除 / 插入空白页 / 重排
- 原生签名图片嵌入、密文涂黑、AES-256 加密、PNG 导出
- 批注由引擎直接写入 PDF Annotation 对象
- Rust 侧通过 `bindgen` 生成的稳定 C ABI 调用（`crates/pdf-core-sys`）
- MCP server（`tools/pdf-mcp-server.mjs`）把引擎能力暴露为 **12 个原生工具**

### 桌面与打包

- Tauri 2 宿主：原生文件对话框、增量保存 Command、`pdf://` 协议骨架
- Windows：NSIS 安装包（中文安装向导，`installMode: both`）+ 免安装 exe
- Android：arm64 APK（release 签名）

## 技术架构

```txt
UI (React 18 + TS + Vite)
  ├─ PdfBackend 接口（渲染后端可替换）
  │    ├─ PdfJsBackend   ← 当前：浏览器 / 桌面通用
  │    └─ NativeBackend  ← 原生瓦片渲染（预留）
  ├─ Ribbon / Sidebar / StatusBar / 模态弹窗
  ├─ AnnotationLayer / CommandStack(+WAL)
  └─ bridge/pdfEditor.ts
       ├─ Tauri Commands（增量保存 / 签名 / 涂黑 / 页面操作 / 加密 / PNG 导出）
       └─ Python sidecar HTTP :8765（格式互转、OCR 备选与降级写入）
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
| NSIS 安装包 | `src-tauri/target/release/bundle/nsis/PDF Studio_0.2.0_x64-setup.exe` | 24 MB |
| 免安装可执行文件 | `src-tauri/target/release/pdf-studio.exe` | 47 MB |

### Android

```bash
cd apps/desktop
PATH="$HOME/.cargo/bin:$PATH" npm run tauri android build
```

产物为 arm64 APK（release 签名），0.2.0 版本约 73 MB。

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
│   │   ├── components/           RibbonToolbar / Sidebar / StatusBar / TabBar / 各类弹窗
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

- 画笔笔迹重载：`/InkList` 写入正确，但前端重载只渲染外接矩形
- 便签内容仍为占位文本，暂未接输入框
- `pdf://` 协议目前返回 404，待原生瓦片渲染接入
- macOS 打包未做（需 macOS 环境）
- 格式互转、Office → PDF 与部分 OCR 路径仍依赖 Python sidecar 与 LibreOffice
- 引擎的命令 JSON 解析为手写实现，后续应换 JSON 库并覆盖全部批注类型

## 许可

源码采用 [MIT License](LICENSE)。随附的第三方组件与模型许可见
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
