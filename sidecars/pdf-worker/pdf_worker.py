#!/usr/bin/env python3
"""
PDF Studio PDF 写入 sidecar (Phase 2 临时后端)。

基于 pikepdf (QPDF 官方 Python 绑定) 实现：
- 标准 PDF Annotation 写入（高亮 / 下划线 / 画笔 / 便签）
- 页面操作（旋转 / 删除 / 重排 / 合并）
- 全量保存（Phase 2 前期）；增量保存由 C++ 引擎提供（待接入）

协议：stdio JSON Lines。每行一个请求，返回一行 JSON。
请求: {"id": 1, "cmd": "open", "args": {...}}
响应: {"id": 1, "ok": true, "result": {...}} 或 {"id": 1, "ok": false, "error": "..."}

文档会话保存在内存中，用 doc_id 标识。
"""
import sys
import json
import os
import traceback
from typing import Any

import pikepdf
from pikepdf import Pdf, Name, Dictionary, Array

DOCS: dict[str, Pdf] = {}
DOC_PATHS: dict[str, str] = {}
SEQ = 0


def make_annotation(args: dict[str, Any]) -> Dictionary:
    """构造标准 PDF Annotation 字典。坐标使用 PDF User Space（左下原点）。"""
    subtype = args.get('subtype', 'Highlight')
    rect = args.get('rect', [0, 0, 0, 0])
    color = args.get('color', [1, 0.85, 0.2])
    opacity = args.get('opacity', 0.45)
    contents = args.get('contents', '')

    annot = Dictionary(
        Type=Name.Annot,
        Subtype=getattr(Name, subtype),
        Rect=Array([float(v) for v in rect]),
        C=Array([float(v) for v in color]),
        CA=float(opacity),
        Contents=str(contents),
        T=str(args.get('author', 'PDF Studio')),
        F=int(args.get('flags', 4)),  # 4 = Print
        NM=str(args.get('id', '')),   # 用自定义 id 作为名称，便于删除
        M=str(args.get('modified', '')),
    )

    if subtype == 'Highlight':
        # QuadPoints: 四顶点，顺序 左上 右上 左下 右下（PDF 规范）
        qp = args.get('quadPoints')
        if qp and len(qp) == 8:
            annot[Name.QuadPoints] = Array([float(v) for v in qp])
        else:
            x1, y1, x2, y2 = rect
            annot[Name.QuadPoints] = Array([x1, y2, x2, y2, x1, y1, x2, y1])

    elif subtype == 'Underline':
        qp = args.get('quadPoints')
        if qp and len(qp) == 8:
            annot[Name.QuadPoints] = Array([float(v) for v in qp])

    elif subtype == 'Ink':
        # InkList: 多条笔画，每条是点坐标数组
        strokes = args.get('inkList', [])
        if strokes:
            annot[Name.InkList] = Array([
                Array([Array([float(x), float(y)]) for x, y in stroke])
                for stroke in strokes
            ])
        annot[Name.BS] = Dictionary(W=float(args.get('width', 2)))

    elif subtype == 'Text':
        # 便签图标：/Name /Comment；/Open 初始展开
        annot[Name.Name] = getattr(Name, args.get('icon', 'Comment'))
        annot[Name.Open] = bool(args.get('open', False))

    elif subtype == 'Square':
        annot[Name.IC] = Array([float(v) for v in color])

    return annot


def get_doc(doc_id: str) -> Pdf:
    if doc_id not in DOCS:
        raise ValueError(f'文档未打开: {doc_id}')
    return DOCS[doc_id]


def cmd_open(args: dict) -> dict:
    global SEQ
    path = args['path']
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    SEQ += 1
    doc_id = f'wdoc-{SEQ}'
    pdf = Pdf.open(path)
    DOCS[doc_id] = pdf
    DOC_PATHS[doc_id] = path
    return {'docId': doc_id, 'numPages': len(pdf.pages), 'name': os.path.basename(path)}


def cmd_open_bytes(args: dict) -> dict:
    """从 base64 字节打开（浏览器 File API 场景）。sidecar 写入临时文件。"""
    import base64
    import tempfile
    global SEQ
    data = base64.b64decode(args['data'])
    SEQ += 1
    tmpdir = tempfile.gettempdir()
    path = os.path.join(tmpdir, f'pdfstudio-{SEQ}.pdf')
    with open(path, 'wb') as f:
        f.write(data)
    pdf = Pdf.open(path)
    doc_id = f'wdoc-{SEQ}'
    DOCS[doc_id] = pdf
    DOC_PATHS[doc_id] = path
    return {'docId': doc_id, 'numPages': len(pdf.pages), 'name': args.get('name', 'document.pdf'), 'path': path}


def cmd_get_info(args: dict) -> dict:
    pdf = get_doc(args['docId'])
    pages = []
    for i, page in enumerate(pdf.pages):
        mb = page.MediaBox
        pages.append({
            'page': i + 1,
            'width': float(mb[2]) - float(mb[0]),
            'height': float(mb[3]) - float(mb[1]),
            'rotate': int(page.get(Name.Rotate, 0)),
        })
    return {'numPages': len(pdf.pages), 'pages': pages}


def cmd_get_annotations(args: dict) -> dict:
    pdf = get_doc(args['docId'])
    page_no = int(args.get('page', 1))
    page = pdf.pages[page_no - 1]
    annots = []
    if Name.Annots in page.obj:
        for ref in page.obj[Name.Annots]:
            try:
                obj = ref.get_object() if hasattr(ref, 'get_object') else ref
                annots.append({
                    'id': str(obj.get(Name.NM, '')),
                    'subtype': str(obj.get(Name.Subtype, '')).lstrip('/'),
                    'rect': [float(v) for v in obj.get(Name.Rect, [])],
                    'contents': str(obj.get(Name.Contents, '')),
                    'color': [float(v) for v in obj.get(Name.C, [])],
                })
            except Exception:
                continue
    return {'annotations': annots}


def cmd_add_annotation(args: dict) -> dict:
    pdf = get_doc(args['docId'])
    page = pdf.pages[int(args['page']) - 1]
    annot = make_annotation(args)
    ref = pdf.make_indirect(annot)
    if Name.Annots not in page.obj:
        page.obj[Name.Annots] = Array([])
    page.obj[Name.Annots].append(ref)
    return {'annotationId': str(args.get('id', '')), 'page': int(args['page'])}


def cmd_remove_annotation(args: dict) -> dict:
    pdf = get_doc(args['docId'])
    page = pdf.pages[int(args['page']) - 1]
    target = str(args['annotationId'])
    if Name.Annots not in page.obj:
        return {'removed': 0}
    annots = page.obj[Name.Annots]
    keep = Array([])
    removed = 0
    for ref in annots:
        obj = ref.get_object() if hasattr(ref, 'get_object') else ref
        if str(obj.get(Name.NM, '')) == target:
            removed += 1
        else:
            keep.append(ref)
    page.obj[Name.Annots] = keep
    return {'removed': removed}


def cmd_rotate_page(args: dict) -> dict:
    pdf = get_doc(args['docId'])
    page = pdf.pages[int(args['page']) - 1]
    delta = int(args.get('delta', 90))
    current = int(page.get(Name.Rotate, 0))
    new = (current + delta) % 360
    page.Rotate = new
    return {'page': int(args['page']), 'rotate': new}


def cmd_delete_page(args: dict) -> dict:
    pdf = get_doc(args['docId'])
    page_no = int(args['page'])
    del pdf.pages[page_no - 1]
    return {'page': page_no, 'numPages': len(pdf.pages)}


def cmd_reorder_pages(args: dict) -> dict:
    pdf = get_doc(args['docId'])
    order = [int(x) - 1 for x in args['order']]  # 新的页序（原页码 1-based）
    if len(order) != len(pdf.pages):
        raise ValueError('reorder: 页码数量不匹配')
    pages = [pdf.pages[i] for i in order]
    # pikepdf: 先全部删除再追加
    while len(pdf.pages) > 0:
        del pdf.pages[-1]
    for p in pages:
        pdf.pages.append(p)
    return {'numPages': len(pdf.pages)}


def cmd_merge(args: dict) -> dict:
    global SEQ
    pdf = get_doc(args['docId'])
    src_path = args['sourcePath']
    with Pdf.open(src_path) as src:
        for p in src.pages:
            pdf.pages.append(p)
    return {'numPages': len(pdf.pages)}


def cmd_save(args: dict) -> dict:
    pdf = get_doc(args['docId'])
    path = args['path']
    pdf.save(path)
    return {'path': path, 'size': os.path.getsize(path)}


def cmd_save_as(args: dict) -> dict:
    return cmd_save(args)


def cmd_close(args: dict) -> dict:
    doc_id = args['docId']
    if doc_id in DOCS:
        DOCS[doc_id].close()
        del DOCS[doc_id]
    DOC_PATHS.pop(doc_id, None)
    return {'closed': True}


def cmd_ping(args: dict) -> dict:
    return {'pong': True, 'version': '0.1.0', 'pikepdf': pikepdf.__version__}


def _wrap_text(text: str, max_width: float, font_size: float) -> list[str]:
    avg_char_w = font_size * 0.55
    cjk_char_w = font_size * 1.0
    lines: list[str] = []
    cur = ''
    cur_w = 0.0
    for ch in text:
        if ch == '\n':
            lines.append(cur)
            cur = ''
            cur_w = 0.0
            continue
        w = cjk_char_w if ord(ch) > 127 else avg_char_w
        if cur and cur_w + w > max_width:
            lines.append(cur)
            cur = ch
            cur_w = w
        else:
            cur += ch
            cur_w += w
    if cur:
        lines.append(cur)
    return lines or ['']


def cmd_reflow_text_block(args: dict) -> dict:
    doc_id = args['docId']
    page_num = int(args['page']) - 1
    target_idx = int(args['index'])
    new_text = str(args['newText'])
    max_width = float(args.get('maxWidth', 400.0))
    font_size = float(args.get('fontSize', 12.0))
    line_height = float(args.get('lineHeight', font_size * 1.35))

    pdf = _DOCS.get(doc_id)
    if pdf is None:
        raise ValueError(f'Document not found: {doc_id}')
    page = pdf.pages[page_num]
    ops = list(pikepdf.parse_content_stream(page))
    if target_idx < 0 or target_idx >= len(ops):
        raise ValueError(f'Invalid operator index: {target_idx}')

    lines = _wrap_text(new_text, max_width, font_size)
    _, operator = ops[target_idx]
    new_ops = []
    for i, line in enumerate(lines):
        if i > 0:
            new_ops.append(([0, -line_height], pikepdf.Operator('Td')))
        new_ops.append(([pikepdf.String(line)], pikepdf.Operator('Tj')))

    ops[target_idx:target_idx + 1] = new_ops
    page.Contents = pdf.make_stream(pikepdf.unparse_content_stream(ops))
    return {'updated': True, 'lines': len(lines)}


def cmd_export_markdown(args: dict) -> dict:
    doc_id = args['docId']
    output = args['output']
    pdf = _DOCS.get(doc_id)
    if pdf is None:
        raise ValueError(f'Document not found: {doc_id}')
    md_parts = []
    for p_idx, page in enumerate(pdf.pages, start=1):
        ops = pikepdf.parse_content_stream(page)
        lines = []
        for operands, operator in ops:
            op_name = str(operator)
            if op_name == 'Tj' and len(operands) >= 1:
                lines.append(str(operands[0]))
            elif op_name == 'TJ' and len(operands) >= 1:
                lines.append(''.join(str(x) for x in operands[0] if isinstance(x, pikepdf.String)))
        md_parts.append(f'## Page {p_idx}\n\n' + '\n'.join(lines))
    content = '\n\n---\n\n'.join(md_parts)
    with open(output, 'w', encoding='utf-8') as f:
        f.write(content)
    return {'output': output, 'pages': len(pdf.pages)}


def cmd_convert_to_office(args: dict) -> dict:
    input_path = args['inputPath']
    fmt = args['format'].lower()  # 'docx' | 'xlsx' | 'pptx'
    output_path = args['outputPath']
    if fmt == 'docx':
        from pdf2docx import Converter
        cv = Converter(input_path)
        cv.convert(output_path)
        cv.close()
    elif fmt == 'xlsx':
        import pdfplumber
        import openpyxl
        wb = openpyxl.Workbook()
        ws = wb.active
        with pdfplumber.open(input_path) as pdf:
            for page in pdf.pages:
                for table in page.extract_tables() or []:
                    for row in table:
                        ws.append([cell or '' for cell in row])
        wb.save(output_path)
    elif fmt == 'pptx':
        from pptx import Presentation
        from pptx.util import Inches
        prs = Presentation()
        with pikepdf.open(input_path) as pdf:
            for idx, page in enumerate(pdf.pages, start=1):
                slide = prs.slides.add_slide(prs.slide_layouts[5])
                tb = slide.shapes.add_textbox(Inches(0.5), Inches(0.5), Inches(9), Inches(6))
                ops = pikepdf.parse_content_stream(page)
                texts = [str(o[0][0]) for o in ops if str(o[1]) == 'Tj' and o[0]]
                tb.text_frame.text = f'Page {idx}\n' + '\n'.join(texts)
        prs.save(output_path)
    else:
        raise ValueError(f'Unsupported format: {fmt}')
    return {'output': output_path, 'format': fmt}


def cmd_office_to_pdf(args: dict) -> dict:
    import subprocess
    input_path = args['inputPath']
    output_dir = args['outputDir']
    res = subprocess.run(
        ['soffice', '--headless', '--convert-to', 'pdf', '--outdir', output_dir, input_path],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        raise RuntimeError(f'LibreOffice conversion failed: {res.stderr}')
    return {'outputDir': output_dir, 'ok': True}


def cmd_eval_form_calc(args: dict) -> dict:
    doc_id = args['docId']
    target_field = args['targetField']
    formula = str(args['formula'])  # e.g. "price * qty"
    pdf = _DOCS.get(doc_id)
    if pdf is None:
        raise ValueError(f'Document not found: {doc_id}')
    acro = pdf.Root.get('/AcroForm')
    if not acro or '/Fields' not in acro:
        return {'updated': False}
    env: dict[str, float] = {}
    for f in acro['/Fields']:
        name = str(f.get('/T', ''))
        if name and '/V' in f:
            try:
                env[name] = float(str(f['/V']))
            except ValueError:
                pass
    result = eval(formula, {'__builtins__': {}}, env)
    for f in acro['/Fields']:
        if str(f.get('/T', '')) == target_field:
            f['/V'] = pikepdf.String(str(result))
            return {'updated': True, 'targetField': target_field, 'value': str(result)}
    return {'updated': False}


def cmd_extract_text_blocks(args: dict) -> dict:
    doc_id = args['docId']
    page_num = int(args['page']) - 1
    pdf = _DOCS.get(doc_id)
    if pdf is None:
        raise ValueError(f'Document not found: {doc_id}')
    page = pdf.pages[page_num]
    ops = pikepdf.parse_content_stream(page)
    blocks = []
    in_text = False
    cur_x, cur_y = 0.0, 0.0
    for idx, (operands, operator) in enumerate(ops):
        op_name = str(operator)
        if op_name == 'BT':
            in_text = True
            cur_x, cur_y = 0.0, 0.0
        elif op_name == 'ET':
            in_text = False
        elif in_text and op_name in ('Td', 'TD') and len(operands) >= 2:
            cur_x += float(operands[0])
            cur_y += float(operands[1])
        elif in_text and op_name == 'Tm' and len(operands) >= 6:
            cur_x = float(operands[4])
            cur_y = float(operands[5])
        elif in_text and op_name == 'Tj' and len(operands) >= 1:
            blocks.append({'index': idx, 'text': str(operands[0]), 'x': cur_x, 'y': cur_y})
        elif in_text and op_name == 'TJ' and len(operands) >= 1:
            parts = [str(item) for item in operands[0] if isinstance(item, pikepdf.String)]
            blocks.append({'index': idx, 'text': ''.join(parts), 'x': cur_x, 'y': cur_y})
    return {'blocks': blocks}


def cmd_replace_text_block(args: dict) -> dict:
    doc_id = args['docId']
    page_num = int(args['page']) - 1
    target_idx = int(args['index'])
    new_text = str(args['newText'])
    pdf = _DOCS.get(doc_id)
    if pdf is None:
        raise ValueError(f'Document not found: {doc_id}')
    page = pdf.pages[page_num]
    ops = list(pikepdf.parse_content_stream(page))
    if target_idx < 0 or target_idx >= len(ops):
        raise ValueError(f'Invalid operator index: {target_idx}')
    operands, operator = ops[target_idx]
    op_name = str(operator)
    if op_name == 'Tj':
        ops[target_idx] = ([pikepdf.String(new_text)], operator)
    elif op_name == 'TJ':
        ops[target_idx] = ([pikepdf.Array([pikepdf.String(new_text)])], operator)
    else:
        raise ValueError(f'Operator at {target_idx} is not Tj/TJ: {op_name}')
    page.Contents = pdf.make_stream(pikepdf.unparse_content_stream(ops))
    return {'updated': True, 'index': target_idx}


def cmd_get_form_fields(args: dict) -> dict:
    doc_id = args['docId']
    pdf = _DOCS.get(doc_id)
    if pdf is None:
        raise ValueError(f'Document not found: {doc_id}')
    fields = []
    acro = pdf.Root.get('/AcroForm')
    if acro and '/Fields' in acro:
        for f in acro['/Fields']:
            name = str(f.get('/T', ''))
            val = str(f.get('/V', '')) if '/V' in f else ''
            ft = str(f.get('/FT', ''))
            if name:
                fields.append({'name': name, 'value': val, 'type': ft})
    return {'fields': fields}


def cmd_set_form_field(args: dict) -> dict:
    doc_id = args['docId']
    name = args['name']
    value = args['value']
    pdf = _DOCS.get(doc_id)
    if pdf is None:
        raise ValueError(f'Document not found: {doc_id}')
    acro = pdf.Root.get('/AcroForm')
    if not acro or '/Fields' not in acro:
        return {'updated': False}
    for f in acro['/Fields']:
        if str(f.get('/T', '')) == name:
            f['/V'] = pikepdf.String(value)
            return {'updated': True, 'name': name, 'value': value}
    return {'updated': False}


def cmd_encrypt(args: dict) -> dict:
    doc_id = args['docId']
    user_pw = args.get('userPassword', '')
    owner_pw = args.get('ownerPassword', '') or user_pw
    output = args['output']
    pdf = _DOCS.get(doc_id)
    if pdf is None:
        raise ValueError(f'Document not found: {doc_id}')
    enc = pikepdf.Encryption(user=user_pw, owner=owner_pw, R=6)
    pdf.save(output, encryption=enc)
    return {'output': output, 'encrypted': True}


COMMANDS = {
    'ping': cmd_ping,
    'open': cmd_open,
    'open_bytes': cmd_open_bytes,
    'get_info': cmd_get_info,
    'get_annotations': cmd_get_annotations,
    'add_annotation': cmd_add_annotation,
    'remove_annotation': cmd_remove_annotation,
    'rotate_page': cmd_rotate_page,
    'delete_page': cmd_delete_page,
    'reorder_pages': cmd_reorder_pages,
    'merge': cmd_merge,
    'save': cmd_save,
    'save_as': cmd_save_as,
    'encrypt': cmd_encrypt,
    'get_form_fields': cmd_get_form_fields,
    'set_form_field': cmd_set_form_field,
    'extract_text_blocks': cmd_extract_text_blocks,
    'replace_text_block': cmd_replace_text_block,
    'reflow_text_block': cmd_reflow_text_block,
    'export_markdown': cmd_export_markdown,
    'eval_form_calc': cmd_eval_form_calc,
    'convert_to_office': cmd_convert_to_office,
    'office_to_pdf': cmd_office_to_pdf,
    'close': cmd_close,
}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            rid = req.get('id')
            cmd = req.get('cmd')
            args = req.get('args', {})
            if cmd not in COMMANDS:
                raise ValueError(f'未知命令: {cmd}')
            result = COMMANDS[cmd](args)
            resp = {'id': rid, 'ok': True, 'result': result}
        except Exception as e:
            resp = {
                'id': req.get('id') if isinstance(req, dict) else None,
                'ok': False,
                'error': str(e),
                'trace': traceback.format_exc() if os.environ.get('PDF_WORKER_DEBUG') else None,
            }
        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + '\n')
        sys.stdout.flush()


if __name__ == '__main__':
    main()
