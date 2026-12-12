# PDF Studio

工业级跨平台 PDF 编辑器 —— 按 `industrial_pdf_editor_plan.md` 方案实施。

完整实施记录（工具链 / Phase 1 / Phase 2 / 原生引擎增量保存 / 已知限制）见
[`docs/IMPLEMENTATION-REPORT.md`](docs/IMPLEMENTATION-REPORT.md)。

## 当前状态：Phase 1 完成 · Phase 2 页面管理与批注系统（进行中）

采用 **Web 原型先行** 策略：UI 层（React 18 + TS + Vite）严格按方案长期保留，
渲染后端先用 PDF.js 跑通，未来替换为 C++ pdf-engine (PDFium + QPDF) 时 UI 零改动。

### 已实现

| 能力 | 状态 | 对应方案章节 |
| :--- | :--- | :--- |
| 多标签文档会话 | ✅ | Phase 1 |
| 瓦片渲染（>150% 切 512px 瓦片） | ✅ | 3.1 |
| 虚拟滚动视口（仅挂载可见页） | ✅ | 3.1 |
| 512MB LRU 瓦片缓存 | ✅ | 3.1 |
| 渲染优先级队列 + 取消令牌 | ✅ | 3.1 |
| 目录大纲树 | ✅ | Phase 1 |
| 全文搜索 + 命中定位 | ✅ | Phase 1 |
| 坐标系映射工具（含 /Rotate 预留） | ✅ | 3.3 |
| 稳定 C ABI 接口 `pdf_engine.h` | ✅ | 2 / 3.2 |
| bindgen FFI 骨架 | ✅ | 2 |
| C++ 引擎 stub | ✅ | 2 |
| Tauri 2.0 宿主 + IPC（原生对话框/文件读取） | ✅ | Phase 1 |
| `pdf://` 自定义协议骨架 | ✅ | 3.1 |
| Windows NSIS 安装包 | ✅ | Phase 1 |
| 标准 PDF 批注写入（高亮/下划线/画笔/矩形/便签） | ✅ | 3.3 / Phase 2 |
| Undo/Redo 命令栈 + WAL 日志 | ✅ | 3.2 |
| 页面旋转 / 删除 | ✅ | Phase 2 |
| PDF sidecar（pikepdf/QPDF 写入后端） | ✅ | Phase 2 |

### 尚未实现（按方案路线图）

- macOS 打包流水线（需 macOS 环境）
- `pdf://` 协议的实际瓦片传输（待 NativeBackend 接入后启用）
- Phase 2 剩余：页面重排/合并 UI、水印、增量保存（pikepdf 10 已移除该 API，待 C++ 引擎实现）、WAL 崩溃恢复 UI
- Phase 3：PaddleOCR Sidecar、AcroForm、PKCS#7 签名、AES-256
- Phase 4：Content Stream IR、字体子集、行内文字编辑

## 运行

```bash
cd apps/desktop
npm install
npm run dev        # http://127.0.0.1:5173
```

打开后点击「打开 PDF」选择文件，或直接用 `public/sample.pdf` 测试
（20 页、带文本和 5 个书签）。

生成测试 PDF：

```bash
python tools/gen_sample_pdf.py apps/desktop/public/sample.pdf
```

## 打包桌面应用（Windows）

```bash
cd apps/desktop
# PATH 需包含 ~/.cargo/bin（tauri CLI 会调用 cargo）
PATH="$HOME/.cargo/bin:$PATH" tauri build
```

产物（均已实测）：

| 产物 | 路径 | 大小 |
| :--- | :--- | :--- |
| NSIS 安装包 | `src-tauri/target/release/bundle/nsis/PDF Studio_0.1.0_x64-setup.exe` | 2.45 MiB |
| 免安装可执行文件 | `src-tauri/target/release/pdf-studio.exe` | 9.7 MiB |

打包程序已实际启动验证：窗口正常、进程稳定、无崩溃日志。

Tauri 宿主结构：

- `src-tauri/src/lib.rs` — 文档会话、`open_document`/`close_document`/`pick_pdf` Commands、`pdf://` 协议骨架
- `src-tauri/src/main.rs` — 入口
- `src-tauri/tauri.conf.json` — 窗口、CSP、NSIS 打包配置
- `src-tauri/capabilities/default.json` — 权限集（dialog:allow-open、窗口控制）
- `src/bridge/tauri.ts` — 前端环境检测；Tauri 下用原生对话框读文件，浏览器下用 `<input>`

## Phase 2：写入后端与批注

### 技术路线

验收标准要求批注文件在 Acrobat/Chrome/Preview 显示一致——必须写标准 PDF Annotation 对象，
前端 Canvas 涂鸦不满足。PDF.js 只读，因此引入写入后端：

```
UI (批注交互层 AnnotationLayer)
  └─ 命令栈 (CommandStack + WAL)
       └─ pdfEditor API (bridge/pdfEditor.ts)
            └─ PDF sidecar HTTP :8765
                 └─ pikepdf (QPDF 官方 Python 绑定)
```

**为什么用 pikepdf sidecar**：它就是 QPDF 的官方绑定，正是方案选的结构编辑引擎；
支持标准批注字典、页面操作、全量保存。未来切 C++ 引擎时只需改 `pdfEditor.ts` 的 transport，
UI 与命令栈零改动——与 Phase 1 换 PDF.js 同一套路。

### 运行 sidecar

```bash
cd sidecars/pdf-worker
python pdf_server.py --port 8765
```

打包后的 Tauri 应用会在启动时自动拉起该服务（Rust `start_pdf_sidecar()`）。
需要本机有 Python 3 + pikepdf（见工具链章节）。

### 已验证的链路

1. 浏览器画高亮 → sidecar 写入标准 `/Annot` 字典（`/Subtype /Highlight` + `/QuadPoints`）
2. Undo → sidecar 删除批注；Redo → 重新写入（实测批注数 1→0→1）
3. 保存 → `qpdf --check` 无语法错误；PDF.js `getAnnotations()` 读回 Highlight
4. 页面旋转 90° / 删除页 → sidecar 状态正确

### 已知限制

- **增量保存未实现**：pikepdf 10.x 移除了 `incremental=True` API。方案要求的"<50ms 增量更新、
  不破坏数字签名"需由 C++ 引擎的 `QPDFWriter` 实现（C ABI 已定义 `pdf_save_incremental`）。
- 画笔（Ink）批注写入了 `/InkList`，但前端重载时只显示外接矩形，未渲染原始笔迹。
- 便签内容为占位文本"便签"，未接输入框。

## 架构：引擎可替换的关键

唯一与渲染后端耦合的文件是 `apps/desktop/src/bridge/PdfJsBackend.ts`。
它实现 `src/types/pdf.ts` 中的 `PdfBackend` 接口。

```text
UI (React)
  └─ PdfBackend 接口
       ├─ PdfJsBackend  ← 当前
       └─ NativeBackend ← 未来：Rust FFI → pdf_engine.h → PDFium + QPDF
```

切换引擎时：

1. 在 `apps/desktop/src-tauri/src/engine/` 实现 Safe Rust Wrappers
2. 新增 `NativeBackend implements PdfBackend`，把调用走 Tauri Commands
3. 在 `bridge/index.ts` 换一行导出即可

`native/pdf-engine/include/pdf_engine.h` 已定义稳定 C ABI，包含渲染、文本提取、
大纲、搜索、增量保存、QPDF 优化等全部接口，绑定生成器在 `crates/pdf-core-sys/build.rs`。

## 工具链（已全部补齐并验证）

一键自检：`bash tools/check-toolchain.sh` → **22/22 通过**。

| 阶段 | 工具 | 版本 / 位置 |
| :--- | :--- | :--- |
| Phase 1 UI | Node.js / npm | v22.23.4 / 10.9.9 |
| Phase 1 宿主 | Rust (MSVC toolchain) | 1.100.1 · `x86_64-pc-windows-msvc` |
| Phase 1 宿主 | Tauri CLI / WebView2 | 2.13.0 / 158.x |
| 构建 | CMake / MSVC / Ninja | 4.5.1 / 19.44 (VS 2022) / 1.13.2 |
| 引擎绑定 | libclang (bindgen) | 18.1.1 |
| 核心引擎 | PDFium | chromium/8206 · `third_party/pdfium`（无 V8） |
| 核心引擎 | QPDF | 12.4.3 · `third_party/qpdf`（MSVC 版 CLI + 静态库） |
| 包管理 | vcpkg | 2026-11-30 · `~/vcpkg` |
| Phase 3 OCR | PaddleOCR / ONNX Runtime / OpenCV | 3.8.0 / 1.32.0 / 4.10 |
| Phase 3 签名 | cryptography (OpenSSL) | 51.0.1 |
| Phase 4 校验 | qpdf CLI / veraPDF CLI / Java | 12.4.3 / 1.30.4 / JDK 21 |

### 验证过的整条链

1. `crates/pdf-core-sys` 的 bindgen 从 `pdf_engine.h` 生成 Rust 绑定 → `cargo test` **7/7 通过**
2. CMake + MSVC 编译 `native/pdf-engine` → 产出 `pdfengine.lib`（调用需带 `/utf-8` 与 MSVC INCLUDE/LIB 环境）
3. QPDF CLI 对测试 PDF 执行 `qpdf --check` → 无语法或流编码错误

### 环境注意事项

- 当前用户**非管理员**：无法用 winget 装系统级工具。Rust 走官方 rustup 脚本、CMake/libclang 走 pip `--user`，均用户级安装。
- **PDFium 不在 vcpkg 官方源**：改用 `bblanchon/pdfium-binaries` 预编译包（选无 V8 版，符合方案"默认禁用 PDF 内嵌 JS"的安全要求）。
- **vcpkg 编译被安全策略拦截**（内部调用 `reg.exe`）：QPDF 改用官方 `msvc64` 预编译包，含 CLI + `qpdf.lib` + `qpdf_static.lib` + 头文件。
- MSVC 编译需先设置 `INCLUDE`/`LIB` 环境变量并初始化 `vcvars64`（见项目 memory 记录）；本机 `cl.exe` 在 VS 2022 Community 下已就绪。
- veraPDF 1.30.4 通过 izPack 自动安装 XML 静默装到 `C:\verapdf`（路径含空格导致 XML 里的 installpath 被忽略，落到默认路径，不影响使用）。CLI 入口：`java -jar ~/verapdf/bin/cli-1.30.4.jar`。用它校验测试 PDF 会返回 FAIL，符合预期——最小生成器造的文件缺 ICC 等 PDF/A 合规元数据。

README 会随阶段推进持续更新。
