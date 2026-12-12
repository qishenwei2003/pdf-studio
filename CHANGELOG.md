# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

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
