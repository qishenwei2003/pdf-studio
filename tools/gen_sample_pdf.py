"""生成带文本和大纲的测试 PDF（仅用标准库）。"""
import sys
from pathlib import Path

PAGES = 20
PAGE_W, PAGE_H = 595, 842


def make_pdf(path: Path, pages: int = PAGES) -> None:
    objs: list[bytes] = []

    def add(body: bytes) -> int:
        objs.append(body)
        return len(objs)

    font_id = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    pages_id = add(b"")  # placeholder, filled later
    outlines_id = add(b"")

    page_ids: list[int] = []
    content_ids: list[int] = []
    for p in range(1, pages + 1):
        text = [
            f"BT /F1 26 Tf 60 760 Td (PDF Studio Test Document - Page {p}) Tj ET",
            "BT /F1 14 Tf 60 720 Td (Industrial PDF Editor Phase 1 Rendering Test) Tj ET",
            f"BT /F1 12 Tf 60 690 Td (Search keyword: alpha beta gamma delta page {p}) Tj ET",
        ]
        for i in range(8):
            text.append(
                f"BT /F1 11 Tf 60 {640 - i * 26} Td "
                f"(Line {i + 1}: sample text content for zoom and tiling validation {p}) Tj ET"
            )
        stream = "\n".join(text).encode("latin-1")
        cid = add(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
        content_ids.append(cid)
        page_ids.append(0)  # filled below

    # 现在创建 Page 对象（放在 content 之后）
    for i in range(pages):
        pid = add(
            b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %d %d] "
            b"/Resources << /Font << /F1 %d 0 R >> >> /Contents %d 0 R >>"
            % (pages_id, PAGE_W, PAGE_H, font_id, content_ids[i])
        )
        page_ids[i] = pid

    objs[pages_id - 1] = (
        b"<< /Type /Pages /Kids ["
        + b" ".join(b"%d 0 R" % pid for pid in page_ids)
        + b"] /Count %d >>" % pages
    )

    # 大纲：3 个顶层 + 每 5 页一个子项
    outline_item_ids: list[int] = []
    entries = [(1, "Introduction", None)] + [
        (p, f"Chapter {p // 5}", None) for p in range(5, pages + 1, 5)
    ]
    for p, title, _ in entries:
        oid = add(
            b"<< /Title (%s) /Parent %d 0 R /Dest [%d 0 R /Fit] >>"
            % (title.encode("latin-1"), outlines_id, page_ids[p - 1])
        )
        outline_item_ids.append(oid)

    first, last = outline_item_ids[0], outline_item_ids[-1]
    kids = b" ".join(b"%d 0 R" % oid for oid in outline_item_ids)
    objs[outlines_id - 1] = (
        b"<< /Type /Outlines /First %d 0 R /Last %d 0 R /Count %d /Kids [%s] >>"
        % (first, last, len(outline_item_ids), kids)
    )
    for i, oid in enumerate(outline_item_ids):
        prev = outline_item_ids[i - 1] if i > 0 else 0
        nxt = outline_item_ids[i + 1] if i < len(outline_item_ids) - 1 else 0
        extra = b""
        if prev:
            extra += b" /Prev %d 0 R" % prev
        if nxt:
            extra += b" /Next %d 0 R" % nxt
        objs[oid - 1] = (
            b"<< /Title (%s) /Parent %d 0 R /Dest [%d 0 R /Fit]%s >>"
            % (
                entries[i][1].encode("latin-1"),
                outlines_id,
                page_ids[entries[i][0] - 1],
                extra,
            )
        )

    catalog_id = add(b"<< /Type /Catalog /Pages %d 0 R /Outlines %d 0 R /PageMode /UseOutlines >>" % (pages_id, outlines_id))
    info_id = add(b"<< /Title (PDF Studio Sample) /Producer (pdf-studio test generator) >>")

    out = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for i, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + body + b"\nendobj\n"

    xref = len(out)
    out += b"xref\n0 %d\n" % (len(objs) + 1)
    out += b"0000000000 65535 f \n"
    for off in offsets[1:]:
        out += b"%010d 00000 n \n" % off
    out += b"trailer\n<< /Size %d /Root %d 0 R /Info %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objs) + 1, catalog_id, info_id, xref
    )
    path.write_bytes(out)
    print(f"生成: {path} ({len(out)} bytes, {pages} 页, {len(entries)} 个书签)")


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("sample.pdf")
    make_pdf(target)
