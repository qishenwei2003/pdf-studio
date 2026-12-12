# 第三方组件与许可

本项目源码采用 [MIT License](LICENSE)。运行/构建时使用或链接的第三方组件如下，
其许可归各自作者所有：

| 组件 | 用途 | 许可 |
| --- | --- | --- |
| [PDFium](https://pdfium.googlesource.com/pdfium/) | PDF 渲染引擎（`third_party/pdfium*`） | BSD-3-Clause |
| [QPDF](https://qpdf.readthedocs.io/) | PDF 结构编辑 / 校验（`third_party/qpdf`） | Apache-2.0 |
| [pikepdf](https://pikepdf.readthedocs.io/) | QPDF 的 Python 绑定（sidecar） | MPL-2.0 |
| [PDF.js](https://mozilla.github.io/pdf.js/) | Web 端渲染后端 | Apache-2.0 |
| [React](https://react.dev/) / React DOM | UI | MIT |
| [Tauri](https://tauri.app/) | 桌面宿主 | Apache-2.0 / MIT |
| [Vite](https://vitejs.dev/) | 前端构建 | MIT |
| [ONNX Runtime](https://onnxruntime.ai/) | OCR 推理 | MIT |
| [PaddleOCR 模型](https://github.com/PaddlePaddle/PaddleOCR) | `src-tauri/models` 内的检测/识别模型 | Apache-2.0 |
| [OpenCV](https://opencv.org/) | 图像预处理（OCR 链路） | Apache-2.0 |

开发期使用但**不随仓库分发**的工具：veraPDF（GPL-3.0，PDF/A 校验）、
MSVC / CMake / vcpkg / Rust toolchain。

> 若再分发预编译产物，请随附上述组件的许可证文本。二进制依赖的获取方式见
> [`docs/DEPENDENCIES.md`](docs/DEPENDENCIES.md)。
