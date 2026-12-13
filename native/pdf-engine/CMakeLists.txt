cmake_minimum_required(VERSION 3.20)
project(pdf_engine LANGUAGES CXX VERSION 0.1.0)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# 第三方依赖来自预编译二进制（Windows x64 / MSVC），位于 third_party/
# PDFium: bblanchon/pdfium-binaries chromium/8206 (无 V8，符合"禁用 JS"安全要求)
# QPDF:   qpdf 12.4.3 msvc64 官方发布包
set(THIRD_PARTY_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../third_party")
if(ANDROID)
    set(PDFIUM_DIR "${THIRD_PARTY_DIR}/pdfium-android")
else()
    set(PDFIUM_DIR "${THIRD_PARTY_DIR}/pdfium")
endif()
set(QPDF_DIR "${THIRD_PARTY_DIR}/qpdf/qpdf-12.4.3-msvc64")

add_library(pdfengine STATIC
    src/pdf_engine.cpp
)

target_include_directories(pdfengine PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

# MSVC 下源码含 UTF-8 注释，强制以 UTF-8 解析（消除 C4819）
if(MSVC)
    target_compile_options(pdfengine PRIVATE /utf-8)
endif()

# PDFium
if(EXISTS "${PDFIUM_DIR}/include/fpdfview.h")
    target_include_directories(pdfengine PRIVATE "${PDFIUM_DIR}/include")
    if(WIN32)
        target_link_libraries(pdfengine PRIVATE "${PDFIUM_DIR}/lib/pdfium.dll.lib")
    elseif(ANDROID)
        target_link_libraries(pdfengine PRIVATE "${PDFIUM_DIR}/lib/libpdfium.so")
    endif()
    message(STATUS "PDFium: ${PDFIUM_DIR} (预编译)")
else()
    message(WARNING "PDFium 未找到，引擎将仅编译 stub")
endif()

# QPDF
if(EXISTS "${QPDF_DIR}/include/qpdf/qpdf.hh")
    target_include_directories(pdfengine PRIVATE "${QPDF_DIR}/include")
    if(WIN32)
        target_link_libraries(pdfengine PRIVATE "${QPDF_DIR}/lib/qpdf.lib")
    endif()
    message(STATUS "QPDF: ${QPDF_DIR} (预编译)")
else()
    message(WARNING "QPDF 未找到，Phase 2 结构编辑不可用")
endif()

# 稳定 C ABI：隐藏内部符号
set_target_properties(pdfengine PROPERTIES
    CXX_VISIBILITY_PRESET hidden
    VISIBILITY_INLINES_HIDDEN ON
)

install(TARGETS pdfengine ARCHIVE DESTINATION lib)
install(FILES include/pdf_engine.h DESTINATION include)

# 增量保存验证程序（可选构建）
option(BUILD_TESTS "Build engine tests" ON)
if(BUILD_TESTS AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/incremental_test.cpp")
    add_executable(incremental_test tests/incremental_test.cpp)
    if(MSVC)
        target_compile_options(incremental_test PRIVATE /utf-8)
    endif()
    target_link_libraries(incremental_test PRIVATE pdfengine)
    # PDFium 导入库与 DLL 路径
    if(WIN32 AND EXISTS "${PDFIUM_DIR}/lib/pdfium.dll.lib")
        target_link_libraries(incremental_test PRIVATE "${PDFIUM_DIR}/lib/pdfium.dll.lib")
    endif()
endif()

if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/pdf_cli.cpp")
    add_executable(pdf_cli tests/pdf_cli.cpp)
    if(MSVC)
        target_compile_options(pdf_cli PRIVATE /utf-8)
    endif()
    target_link_libraries(pdf_cli PRIVATE pdfengine)
    if(WIN32 AND EXISTS "${PDFIUM_DIR}/lib/pdfium.dll.lib")
        target_link_libraries(pdf_cli PRIVATE "${PDFIUM_DIR}/lib/pdfium.dll.lib")
    endif()
    if(WIN32 AND EXISTS "${QPDF_DIR}/lib/qpdf.lib")
        target_link_libraries(pdf_cli PRIVATE "${QPDF_DIR}/lib/qpdf.lib")
    endif()
endif()
