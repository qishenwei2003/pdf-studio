# PDF Studio 实施报告

> 记录范围：工具链搭建 → Phase 1 桌面打包 → Phase 2 批注系统 → 原生引擎增量保存
> 生成时间：2026-12-12
> 代码位置：`pdf-studio/`

---

## 1. 总体状态

| 阶段 | 目标 | 状态 |
| :--- | :--- | :--- |
| 工具链 | 各阶段所需依赖全部就位 | 完成，自检 22/22 通过 |
| Phase 1 | 基础架构与极速阅读器 + Windows 打包 | 完成 |
| Phase 2 | 页面管理与批注系统 | 核心完成，部分收尾项待做 |
| 原生引擎 | C ABI 打通、增量保存 | 完成，实测 13-15 ms |

交付物：

| 产物 | 路径 | 大小 |
| :--- | :--- | :--- |
| Windows NSIS 安装包 | `apps/desktop/src-tauri/target/release/bundle/nsis/PDF Studio_0.1.0_x64-setup.exe` | 2.46 MiB |
| 免安装可执行文件 | `apps/desktop/src-tauri/target/release/pdf-studio.exe` | 9.7 MiB |
| 原生引擎静态库 | `native/pdf-engine/build-ninja/pdfengine.lib` | 779 KB |
| 增量保存验证程序 | `native/pdf-engine/build-ninja/incremental_test.exe` | — |

---

## 2. 工具链

一键自检脚本：`bash tools/check-toolchain.sh`，当前 **22/22 通过**。

### 2.1 清单

| 用途 | 工具 | 版本 |
| :--- | :--- | :--- |
| 前端运行时 | Node.js / npm | 22.23.4 / 10.9.9 |
| 宿主语言 | Rust | 1.100.1（`x86_64-pc-windows-msvc`） |
| 桌面框架 | Tauri CLI / WebView2 | 2.13.0 / 158.x |
| 构建 | CMake / MSVC / Ninja | 4.5.1 / 19.44（VS 2022） / 1.13.2 |
| FFI 绑定 | libclang（bindgen） | 18.1.1 |
| 渲染与批注 | PDFium | chromium/8206（无 V8） |
| 结构编辑 | QPDF | 12.4.3（MSVC 版） |
| 包管理 | vcpkg | 2026-11-30 |
| OCR | PaddleOCR / ONNX Runtime / OpenCV | 3.8.0 / 1.32.0 / 4.10 |
| 密码学 | cryptography（OpenSSL） | 51.0.1 |
| PDF 校验 | qpdf CLI / veraPDF CLI / JDK | 12.4.3 / 1.30.4 / 21 |

### 2.2 安装过程中绕过的障碍

环境限制导致若干标准路径不可用，全部改用替代方案：

| 障碍 | 原因 | 解决方案 |
| :--- | :--- | :--- |
| winget 装系统级工具失败 | 无管理员权限 | Rust 走官方 rustup 脚本，CMake/libclang 走 `pip --user` |
| Rust 默认 GNU 工具链与 MSVC 库不兼容 | rustup 脚本默认行为 | 显式安装并切换 `stable-x86_64-pc-windows-msvc` |
| vcpkg 无 pdfium 端口 | 官方源未收录 | 改用 `bblanchon/pdfium-binaries` 预编译包，选无 V8 版本（符合"禁用 PDF 内嵌 JS"安全要求） |
| vcpkg 编译 qpdf 失败 | 内部调用 `reg.exe` 被安全策略拦截 | 改用 QPDF 官方 `msvc64` 预编译包（含 CLI + 静态库 + 头文件） |
| MSVC 编译中文注释报 C4819 | 默认代码页 936 | CMake 加 `/utf-8` |
| 无法通过 `vcvars64.bat` 初始化环境 | 安全策略禁止调用 cmd.exe | 显式设置 `INCLUDE`/`LIB`/`PATH` 给 CMake Ninja generator |
| veraPDF 仅提供交互式安装包 | 官方只发布 izPack GUI 安装器 | 编写 izPack 自动安装 XML，无人值守安装成功 |

---

## 3. Phase 1：基础架构与极速阅读器

### 3.1 已实现能力

| 能力 | 说明 |
| :--- | :--- |
| 多标签文档会话 | 独立 docId，各自维护滚动位置、缩放、页码 |
| 瓦片渲染 | 缩放 >150% 时按 512px 切瓦片，仅请求视口内瓦片 |
| 虚拟滚动 | 仅挂载可见页 ±2 屏，500 页文档不创建 500 个 canvas |
| 512 MB LRU 瓦片缓存 | 按字节计量的淘汰策略 |
| 渲染优先级队列 | 可见页优先，离屏任务可取消 |
| 目录大纲树 | 解析 PDF outline，支持跳转 |
| 全文搜索 | 命中高亮 + 定位到页 |
| 坐标系映射 | CSS px ↔ PDF pt ↔ 设备像素，预留 `/Rotate` 处理 |

### 3.2 架构：渲染后端可替换

唯一与渲染后端耦合的文件是 `apps/desktop/src/bridge/PdfJsBackend.ts`，它实现 `src/types/pdf.ts` 的 `PdfBackend` 接口。

```
UI (React)
  └─ PdfBackend 接口
       ├─ PdfJsBackend  ← 当前（浏览器与桌面通用）
       └─ NativeBackend ← 原生引擎接入后
```

### 3.3 Tauri 桌面宿主

`apps/desktop/src-tauri/` 结构：

| 文件 | 职责 |
| :--- | :--- |
| `src/lib.rs` | 文档会话、IPC Commands、`pdf://` 协议骨架、sidecar 启动 |
| `src/main.rs` | 程序入口 |
| `src/engine.rs` | pdf-engine C ABI 的 Safe Rust 包装 |
| `tauri.conf.json` | 窗口、CSP、NSIS 打包配置 |
| `capabilities/default.json` | 权限集（dialog、窗口控制） |
| `icons/` | 多尺寸 PNG + ICO |

已注册的 Commands：

- `open_document` / `close_document` — 文件读取与释放
- `pick_pdf` — 原生文件对话框
- `save_incremental` — 原生增量保存（详见第 5 节）
- `engine_version` — 引擎版本查询

前端 `src/bridge/tauri.ts` 做环境检测：Tauri 下走原生对话框，浏览器下走 `<input type="file">`，同一套 UI 代码两端可用。

### 3.4 打包

```bash
cd apps/desktop
PATH="$HOME/.cargo/bin:$PATH" tauri build
```

产物已实测启动：窗口正常、进程稳定、无崩溃日志。

---

## 4. Phase 2：页面管理与批注系统

### 4.1 技术路线

验收标准要求批注文件在 Acrobat / Chrome / macOS Preview 中显示一致。前端 Canvas 涂鸦无法满足，必须写入标准 PDF Annotation 对象。PDF.js 只读，因此引入写入后端：

```
UI (AnnotationLayer)
  └─ CommandStack（命令模式 + WAL）
       └─ bridge/pdfEditor.ts
            ├─ 原生引擎（Tauri Command，增量保存）
            └─ PDF sidecar HTTP :8765（降级全量保存）
                 └─ pikepdf（QPDF 官方 Python 绑定）
```

### 4.2 批注功能

支持 6 种工具（含选择）：

| 工具 | PDF Subtype | 写入字段 |
| :--- | :--- | :--- |
| 高亮 | `/Highlight` | `/Rect` + `/QuadPoints` + `/C` |
| 下划线 | `/Underline` | `/Rect` + `/QuadPoints` |
| 画笔 | `/Ink` | `/InkList` + `/BS`（线宽） |
| 矩形 | `/Square` | `/Rect` + `/IC` |
| 便签 | `/Text` | `/Name`（图标）+ `/Open` |
| 选择 | — | 不写入 |

交互流程：SVG 覆盖层实时绘制草稿 → 鼠标抬起提交 Command → 后端写入标准 Annotation → 重新加载显示。

坐标转换：前端 CSS px（左上原点）↔ PDF User Space（左下原点，pt），`pdf_y = pageHeight - css_y`。

### 4.3 Undo / Redo 与 WAL

`src/store/commandStack.ts` 实现命令模式：

- 每个命令包含 `do()` / `undo()` / `payload` / `timestamp`
- 执行后写入 localStorage WAL（上限 1000 条，防无限增长）
- 提供 `exportCommands()` 导出当前生效命令，供原生引擎批量应用
- 快捷键：Ctrl+Z 撤销、Ctrl+Y 重做、Ctrl+S 保存

### 4.4 页面操作

已实现：顺时针旋转 90°、删除当前页。

### 4.5 写入后端 sidecar

`sidecars/pdf-worker/` 两个文件：

| 文件 | 职责 |
| :--- | :--- |
| `pdf_worker.py` | 命令实现：open / open_bytes / get_info / get_annotations / add_annotation / remove_annotation / rotate_page / delete_page / reorder_pages / merge / save / close |
| `pdf_server.py` | HTTP 包装，监听 `127.0.0.1:8765`，供前端 fetch 调用 |

打包后的 Tauri 应用在启动时自动探测并拉起该服务（`lib.rs` 的 `start_pdf_sidecar()`）。

### 4.6 端到端验证结果

使用 Playwright 在真实浏览器中验证：

| 验证项 | 结果 |
| :--- | :--- |
| 拖拽绘制高亮 | sidecar 写入 `/Annot /Subtype /Highlight`，坐标正确 |
| 撤销 | 批注数 1 → 0 |
| 重做 | 批注数 0 → 1 |
| 保存后 `qpdf --check` | 无语法或流编码错误 |
| 保存后 PDF.js `getAnnotations()` | 读回 `Highlight`，rect 正确 |
| 页面旋转 90° | sidecar 状态 `rotate=90` |
| 删除页 | 页数 20 → 19 |
| 打包 exe 启动 | 日志 `[sidecar] 已启动 pid=...`，health 返回 200 |

---

## 5. 原生引擎与增量保存（关键技术突破）

### 5.1 问题

方案要求增量保存"<50ms、不破坏数字签名"。实现过程中发现两条原定路径都不可行：

1. **pikepdf 10.x 移除了 `incremental=True` 参数**，Python 侧无法做增量保存
2. **QPDF 12.4.3 的 C++ API 与 CLI 都没有增量更新能力**。`QPDFWriter` 只有 `writeStandard()` 与 `writeLinearized()` 两条全量重写路径，源码中不存在 `setIncrementUpdate` 一类接口（此前基于旧版记忆的判断有误，已核实头文件与源码）

### 5.2 解决方案

改用 **PDFium 的 `FPDF_SaveAsCopy` + `FPDF_INCREMENTAL` 标志**。PDFium 原生支持增量更新：保留原文件字节不变，在末尾追加变更对象与新 xref，trailer 用 `/Prev` 指回旧 xref。数字签名写在原字节里，因此不会被破坏。

`native/pdf-engine/src/pdf_engine.cpp` 从 stub 变为真实实现：

| 函数 | 实现 |
| :--- | :--- |
| `pdf_document_open_path` | PDFium `FPDF_LoadDocument`（从文件加载以保留原始字节） |
| `pdf_document_open` | PDFium `FPDF_LoadMemDocument` |
| `pdf_get_page_size` | `FPDF_GetPageWidthF` / `FPDF_GetPageHeightF` |
| `pdf_apply_command_json` | 解析 JSON 命令，用 `FPDFPage_CreateAnnot` + `FPDFAnnot_SetRect` + `FPDFAnnot_AppendAttachmentPoints` + `FPDFAnnot_SetColor` 写批注 |
| `pdf_save_incremental` | `FPDF_SaveAsCopy(..., FPDF_INCREMENTAL)` |
| `pdf_save_optimized` | `FPDF_SaveAsCopy(..., FPDF_NO_INCREMENTAL)` |

自定义 `FPDF_FILEWRITE` 回调把输出写入内存缓冲，再落盘。

### 5.3 验证结果

`native/pdf-engine/tests/incremental_test.cpp` 实测输出：

```
页数: 20
应用批注: OK
增量保存: OK (13.01 ms)
原文件 24937 bytes, 输出 26252 bytes, 前缀一致: YES
批注数: 1 | 类型: Highlight
```

| 指标 | 结果 | 判定 |
| :--- | :--- | :--- |
| 耗时 | 13.01 ms | 达标（要求 <50ms） |
| 原文件字节前缀 | 完全一致 | 数字签名不受影响 |
| 增量结构 | `/Prev 23836` 指向原 xref 偏移 | 符合 PDF 规范 7.5.6 |
| `qpdf --check` | 无语法或流编码错误 | 通过 |
| PDF.js 读回 | `Highlight`，rect 正确 | 通过 |

### 5.4 Rust 集成

`apps/desktop/src-tauri/src/engine.rs` 封装 unsafe FFI，提供 RAII 句柄 `NativeDocument`：

- `open()` — 从路径打开
- `apply_commands()` — 应用批注命令
- `save_incremental()` — 增量保存

所有 unsafe 调用集中在该模块，Tauri Commands 只接触安全接口。文档句柄实现了 `Drop`，自动释放 C++ 对象。

`crates/pdf-core-sys/build.rs` 用 bindgen 从 `pdf_engine.h` 生成绑定，并链接 `pdfengine.lib` 与 `pdfium.dll.lib`。

### 5.5 前端保存策略

`App.tsx` 的 `doSave()` 分级处理：

1. Tauri 环境 + 有源文件路径 + 有命令栈 → 调 `save_incremental`（增量，保留签名）
2. 上述任一条件不满足 → 降级到 sidecar 全量保存
3. 两者都失败 → 报错提示

这样浏览器开发环境与桌面环境都能保存，且桌面环境优先走最优路径。

---

## 6. 已知限制

### 6.1 功能缺口

| 项目 | 状态 | 说明 |
| :--- | :--- | :--- |
| 画笔笔迹重载 | 部分 | 写入 `/InkList` 正确，但前端重载时只渲染外接矩形，未绘制原始笔迹 |
| 便签内容输入 | 未做 | 内容为占位文本"便签"，未接输入框 |
| 页面重排 / 合并 UI | 未做 | sidecar 已有 `reorder_pages` / `merge` 命令，缺前端交互 |
| 水印 | 未做 | — |
| WAL 崩溃恢复 UI | 未做 | WAL 已落盘，缺启动时重放与提示 |
| `pdf://` 协议 | 骨架 | 当前返回 404，待原生渲染接入后传瓦片 |
| macOS 打包 | 未做 | 需 macOS 环境 |

### 6.2 技术债

| 项目 | 说明 |
| :--- | :--- |
| 引擎 JSON 解析 | `pdf_apply_command_json` 用手写 `strstr` 提取字段，仅支持 `highlight`。生产环境应换 nlohmann/json 并覆盖全部批注类型 |
| 前端保存切换未重新打包验证 | 引擎层与 Rust 层均已单独验证，但"前端 → Tauri Command → 增量保存"的完整链路尚未重新打包实测 |
| 批注双写 | 批注同时写 sidecar 与原生引擎（保存时），存在状态不一致风险。原生渲染接入后应统一到引擎 |

---

## 7. 项目结构

```
pdf-studio/
├── apps/desktop/                 前端 + Tauri 宿主
│   ├── src/
│   │   ├── bridge/               PdfJsBackend / pdfEditor / tauri
│   │   ├── components/           Toolbar / TabBar / Sidebar / AnnotToolbar
│   │   ├── store/                documentStore / commandStack / annotationStore
│   │   ├── viewer/               VirtualViewer / PageView / AnnotationLayer / TileScheduler
│   │   └── types/                PdfBackend 接口定义
│   └── src-tauri/                Rust 宿主（lib.rs / engine.rs / tauri.conf.json）
├── crates/pdf-core-sys/          bindgen 生成的 C ABI 绑定
├── native/pdf-engine/            C++ 引擎（PDFium + QPDF）
│   ├── include/pdf_engine.h      稳定 C ABI 契约
│   ├── src/pdf_engine.cpp        实现
│   └── tests/incremental_test.cpp 增量保存验证
├── sidecars/pdf-worker/          Python 写入后端（pikepdf）
├── third_party/                  PDFium / QPDF / veraPDF 预编译包
├── tools/                        check-toolchain.sh / gen_sample_pdf.py
└── docs/                         本报告
```

---

## 8. 下一步建议

按优先级：

1. **重新打包并实测增量保存完整链路** — 引擎与 Rust 层已验证，需确认前端到 Command 的端到端可用
2. **统一批注写入路径** — 移除双写，批注只走原生引擎，避免状态不一致
3. **补齐 Phase 2 收尾** — 页面重排/合并 UI、水印、Ink 笔迹渲染、便签输入框
4. **进入 Phase 3** — PaddleOCR Sidecar、AcroForm、PKCS#7 真实签名、AES-256 加密

Phase 3 的 PKCS#7 签名依赖本阶段打通的增量保存能力（签名后不能全量重写），因此第 1 项应优先完成。
