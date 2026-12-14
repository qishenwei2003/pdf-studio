# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.3.0] - 2026-12-14

全面解决技术债与手机端触控交互重构：

- **画笔与便签完善**：C++ 侧新增 `pdf_get_annotations_json` / `pdf_update_comment_annot` / `pdf_remove_annot_at`，重载时真实解析 `/InkList` 笔迹路径而非外接矩形；点击页面便签图标弹出真实内容编辑/删除浮层。
- **原生 `pdf://` 瓦片协议上线**：实现 C++ `pdf_render`（支持整页与指定瓦片矩阵裁剪）与 Tauri `pdf://localhost/tile/...`、`pdf://localhost/health` 协议，返回 PNG 二进制流。
- **彻底移除 Python / LibreOffice 依赖**：新增纯 Rust OOXML 与 PDFium 格式互转引擎（`converter.rs`），支持离线 PDF ⇄ `.docx` / `.xlsx` / `.md` / `.txt` 与内置 ONNX PP-OCRv3。
- **引擎命令解析重构**：`pdf_apply_command_json` 替换为 `nlohmann/json` v3.11.3，覆盖 `highlight`、`underline`、`ink`（含 `inkList`）、`square`、`text`（含 `contents`）全部 5 类批注。
- **Android 手机端交互重排**：新增移动端顶部精简栏、底部 5 键主导航与滑出式子工具条、底部弹出侧栏/弹窗、统一 `PointerEvent` 触控绘图及双指捏合缩放。

## [0.2.0] - 2026-12-13

商业级界面重构与核心原生能力补齐版本（纯原生零 sidecar 依赖，支持 Windows x64 与 Android arm64）。

### 新增

- **商业级 UI 重构**
  - 5 标签 Ribbon 功能区（主页 / 编辑 / 批注 / 页面 / 保护与工具）与快速访问工具栏
  - 4 标签集成侧边栏（页面缩略图 / 文档大纲 / 批注汇总 / 全文搜索）与底部状态栏
  - 暗色专业 / 浅色商业双主题切换、统一线性 SVG 图标库、非阻塞 Toast 提示、文件拖放与最近文档卡片
  - 独立商业弹窗与抽屉：手写/文字/上传透明签名弹窗、页面缩略图组织器、AES-256 密码保护、PDF 拆分提取、AcroForm 表单抽屉、水印实时预览
- **底层原生 C++ / Rust 引擎与 MCP 扩展**
  - 原生透明图片与电子签名永久嵌入 (`native_insert_image`)
  - 永久密文涂黑并抹除底层对象 (`native_redact_rect`)
  - 原生页面旋转、删除页、插入 A4 空白页、页面顺序重排 (`native_rotate_page` / `native_delete_page` / `native_insert_blank_page` / `native_reorder_pages`)
  - Windows 端 QPDF R6 AES-256 强加密 (`native_encrypt_pdf`) 与高清 PNG 导出 (`native_save_png_bytes`)
  - MCP Server (`tools/pdf-mcp-server.mjs`) 扩展至 12 个原生工具

## [0.1.0] - 2026-12-12

首个可用版本：阅读器 + 批注 + 页面操作 + 原生增量保存（保留签名），提供 Windows 与 Android 构建。

### 新增

- **阅读器**
  - 多标签文档会话（独立缩放 / 页码 / 滚动位置）
  - 瓦片渲染：缩放 >150% 时按 512px 切瓦片，仅请求视口内瓦片
  - 虚拟滚动：只挂载可见页 ±2 屏
  - 512 MB LRU 瓦片缓存与渲染优先级队列（离屏任务可取消）
  - 目录大纲、全文搜索与命中定位
  - 坐标系映射（CSS px ↔ PDF pt ↔ 设备像素，预留 `/Rotate`）
- **批注与页面**
  - 高亮 / 下划线 / 画笔 / 矩形 / 便签，写入标准 PDF Annotation（`/Highlight`、`/Underline`、`/Ink`、`/Square`、`/Text`）
  - Undo / Redo 命令栈 + localStorage WAL（上限 1000 条）
  - 页面旋转 90°、删除页
  - 多 PDF 合并、拆分
- **编辑与专业工具**
  - 文本块提取 / 替换
  - AcroForm 表单字段读取与填写
  - 全页面斜向文字水印
  - 注释与签名图章
  - 本地 PaddleOCR（检测 + 识别，ONNX Runtime）
  - PDF → DOCX / XLSX / PPTX（pdf2docx / pdfplumber / python-pptx）；Office → PDF（LibreOffice）
  - 用户密码加密保存
- **原生引擎**
  - C++ 引擎（PDFium + QPDF）经稳定 C ABI 暴露，Rust 侧 bindgen 绑定
  - 基于 `FPDF_SaveAsCopy(..., FPDF_INCREMENTAL)` 的增量保存：20 页文档 13.01 ms，保留原文件字节前缀与数字签名
  - `pdf://` 自定义协议骨架
  - MCP server（`tools/pdf-mcp-server.mjs`）暴露引擎 CLI 能力
- **桌面与分发**
  - Tauri 2 宿主：原生文件对话框、增量保存 Command、启动时拉起 Python sidecar
  - Windows NSIS 安装包与免安装 exe
  - Android arm64 APK（release 签名）

### 已知限制

- 画笔笔迹重载只渲染外接矩形，未绘制原始笔迹
- 便签内容为占位文本，未接输入框
- 页面重排 / 合并的 UI 交互未完成（sidecar 已有命令）
- `pdf://` 协议当前返回 404，待原生瓦片渲染接入
- macOS 打包未做
- 引擎 JSON 解析为手写实现，目前只覆盖高亮类批注
- 批注存在 sidecar 与原生引擎双写，后续应统一到引擎

[0.1.0]: https://github.com/qishenwei2003/pdf-studio/releases/tag/v0.1.0
