"""Real multi-format document parser (PDF, DOCX, MD, TXT, CSV, JSON) and overlap semantic chunker."""

from __future__ import annotations

import io
import re
from pathlib import Path


def parse_uploaded_file(filename: str, raw_bytes: bytes) -> str:
    """Extract clean plain text from uploaded enterprise documents."""
    ext = Path(filename).suffix.lower()

    if ext == ".pdf":
        # Primary: pypdfium2 (fast native PDFium binding)
        try:
            import pypdfium2 as pdfium

            pdf = pdfium.PdfDocument(raw_bytes)
            pages: list[str] = []
            for i in range(len(pdf)):
                page = pdf[i]
                textpage = page.get_textpage()
                txt = textpage.get_text_range()
                if txt and txt.strip():
                    pages.append(txt.strip())
                textpage.close()
                page.close()
            pdf.close()
            if pages:
                return "\n\n".join(pages)
        except Exception:
            pass
        # Fallback: pdfplumber
        try:
            import pdfplumber

            with pdfplumber.open(io.BytesIO(raw_bytes)) as pdf:
                pages = [(p.extract_text() or "").strip() for p in pdf.pages]
                return "\n\n".join(p for p in pages if p)
        except Exception as exc:
            raise ValueError(f"PDF 解析失败：{exc}") from exc

    if ext == ".docx":
        try:
            from docx import Document

            doc = Document(io.BytesIO(raw_bytes))
            parts: list[str] = []
            for p in doc.paragraphs:
                if p.text.strip():
                    parts.append(p.text.strip())
            for table in doc.tables:
                for row in table.rows:
                    cells = [c.text.strip() for c in row.cells if c.text.strip()]
                    if cells:
                        parts.append(" | ".join(cells))
            return "\n".join(parts)
        except Exception as exc:
            raise ValueError(f"Word (.docx) 解析失败：{exc}") from exc

    if ext in (".md", ".txt", ".csv", ".json", ".log"):
        for encoding in ("utf-8", "utf-8-sig", "gb18030"):
            try:
                return raw_bytes.decode(encoding)
            except UnicodeDecodeError:
                continue
        return raw_bytes.decode("utf-8", errors="ignore")

    raise ValueError(f"暂不支持的文件格式 {ext}（支持 .pdf / .docx / .md / .txt / .csv / .json）")


def semantic_chunk_text(text: str, max_chars: int = 260, overlap: int = 45) -> list[str]:
    """Structure-aware Markdown heading / paragraph splitter with sliding overlap."""
    normalized = text.replace("\r\n", "\n").strip()
    if not normalized:
        return []

    # Split first by double newline or Markdown headings, then sentences if paragraph is too long
    blocks = [b.strip() for b in re.split(r"\n{2,}|(?=^#{1,4}\s)", normalized, flags=re.MULTILINE) if b.strip()]
    units: list[str] = []
    for block in blocks:
        if len(block) <= max_chars:
            units.append(block)
        else:
            sents = [s.strip() for s in re.split(r"(?<=[。！？.!?\n])", block) if s.strip()]
            units.extend(sents)

    chunks: list[str] = []
    buf = ""
    for unit in units:
        if len(buf) + len(unit) + 1 <= max_chars:
            buf = f"{buf}\n{unit}".strip() if buf else unit
        else:
            if buf:
                chunks.append(buf)
                tail = buf[-overlap:].strip() if overlap > 0 and len(buf) > overlap else ""
                buf = f"{tail} {unit}".strip() if tail else unit
            else:
                # Single oversized sentence hard slice
                for i in range(0, len(unit), max_chars - overlap):
                    piece = unit[i : i + max_chars].strip()
                    if piece:
                        chunks.append(piece)
                buf = ""
    if buf:
        chunks.append(buf)
    return chunks
