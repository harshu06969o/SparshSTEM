"""Isolated pypdfium2 worker and safe temporary PDF storage for the teacher studio."""

from __future__ import annotations

import argparse
import base64
import json
import math
import os
import re
import secrets
import struct
import subprocess
import sys
import threading
import time
import zlib
from contextlib import closing
from pathlib import Path
from typing import Any, Literal

from checks import validate_normalized_box

RUNTIME_DIR = Path(__file__).resolve().parent / "runtime"
DOC_ID_RE = re.compile(r"^[a-f0-9]{32}$")

MAX_PDF_BYTES = 15 * 1024 * 1024
MAX_REQUEST_BYTES = MAX_PDF_BYTES + 256 * 1024  # Headroom for multipart headers/boundaries.
MAX_PDF_PAGES = 40
MAX_RENDER_PIXELS = 4_000_000
TARGET_MAX_EDGE_PX = 1200
MIN_CROP_PX = 16
MAX_ASPECT_RATIO = 8.0
MAX_TEXT_CHARS = 40_000
WORKER_TIMEOUT_SECONDS = 30.0
DOCUMENT_TTL_SECONDS = 30 * 60

# Serialize PDFium subprocess execution so low-RAM laptops never stack concurrent renders.
_WORKER_LOCK = threading.Lock()

TextQuality = Literal["text_present", "sparse_or_empty", "possible_garbled"]


class PDFError(RuntimeError):
    """Base exception for safe PDF handling errors."""


class PDFTooLargeError(PDFError):
    """Raised when an uploaded PDF exceeds the 15 MiB limit."""


class PDFEncryptedError(PDFError):
    """Raised when a PDF requires a password or uses unsupported encryption."""


class PDFInvalidError(PDFError):
    """Raised when bytes are not a valid or parseable PDF within page limits."""


class PDFUnsupportedLayoutError(PDFError):
    """Raised when page dimensions or aspect ratios exceed safe rendering budgets."""


class PDFPageOutOfRangeError(PDFError):
    """Raised when a requested page number is outside 1..pageCount."""


class PDFCropInvalidError(PDFError):
    """Raised when a crop box is invalid or smaller than the minimum pixel threshold."""


class PDFTimeoutError(PDFError):
    """Raised when the isolated PDFium worker exceeds the timeout."""


class PDFNotFoundError(PDFError):
    """Raised when a studio document ID is invalid, missing, or expired."""


def ensure_runtime_dir(runtime_dir: Path = RUNTIME_DIR) -> Path:
    runtime_dir.mkdir(parents=True, exist_ok=True)
    return runtime_dir


def validate_doc_id(doc_id: str) -> str:
    if not DOC_ID_RE.match(doc_id):
        raise PDFNotFoundError("Document ID is invalid.")
    return doc_id


def _doc_paths(doc_id: str, runtime_dir: Path = RUNTIME_DIR) -> tuple[Path, Path]:
    safe_id = validate_doc_id(doc_id)
    return runtime_dir / f"{safe_id}.pdf", runtime_dir / f"{safe_id}.json"


def cleanup_expired_documents(
    runtime_dir: Path = RUNTIME_DIR, now: float | None = None
) -> int:
    """Delete expired PDFs and metadata files outside the web root."""
    if not runtime_dir.exists():
        return 0
    current = time.time() if now is None else now
    removed = 0
    for meta_path in runtime_dir.glob("*.json"):
        if not DOC_ID_RE.match(meta_path.stem):
            continue
        pdf_path = runtime_dir / f"{meta_path.stem}.pdf"
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            expires_at = float(meta.get("expiresAt", 0))
        except (OSError, ValueError, TypeError):
            expires_at = 0
        if expires_at <= current:
            _unlink_quietly(pdf_path)
            _unlink_quietly(meta_path)
            removed += 1
    return removed


def delete_document(doc_id: str, runtime_dir: Path = RUNTIME_DIR) -> bool:
    pdf_path, meta_path = _doc_paths(doc_id, runtime_dir)
    existed = pdf_path.exists() or meta_path.exists()
    _unlink_quietly(pdf_path)
    _unlink_quietly(meta_path)
    return existed


def load_document_meta(doc_id: str, runtime_dir: Path = RUNTIME_DIR) -> dict[str, Any]:
    cleanup_expired_documents(runtime_dir)
    pdf_path, meta_path = _doc_paths(doc_id, runtime_dir)
    if not pdf_path.exists() or not meta_path.exists():
        raise PDFNotFoundError("Document was not found or has expired.")
    try:
        return json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise PDFNotFoundError("Document metadata could not be read.") from exc


def save_validated_pdf(
    temp_pdf_path: Path,
    size_bytes: int,
    runtime_dir: Path = RUNTIME_DIR,
    timeout_seconds: float = WORKER_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """Verify PDF signature and parse metadata in a worker process, then store under a random ID."""
    ensure_runtime_dir(runtime_dir)
    cleanup_expired_documents(runtime_dir)

    if size_bytes <= 0:
        _unlink_quietly(temp_pdf_path)
        raise PDFInvalidError("Uploaded file is empty.")
    if size_bytes > MAX_PDF_BYTES:
        _unlink_quietly(temp_pdf_path)
        raise PDFTooLargeError(f"PDF exceeds the {MAX_PDF_BYTES // (1024 * 1024)} MiB limit.")

    with temp_pdf_path.open("rb") as handle:
        header = handle.read(8)
    if not header.startswith(b"%PDF-"):
        _unlink_quietly(temp_pdf_path)
        raise PDFInvalidError("File does not start with a valid %PDF- signature.")

    try:
        inspection = _run_worker(
            {"mode": "inspect", "pdfPath": str(temp_pdf_path)},
            timeout_seconds=timeout_seconds,
        )
    except Exception:
        _unlink_quietly(temp_pdf_path)
        raise

    doc_id = secrets.token_hex(16)
    final_pdf, meta_path = _doc_paths(doc_id, runtime_dir)
    now = time.time()
    meta = {
        "docId": doc_id,
        "pageCount": inspection["pageCount"],
        "sizeBytes": size_bytes,
        "createdAt": round(now, 3),
        "expiresAt": round(now + DOCUMENT_TTL_SECONDS, 3),
        "pages": inspection["pages"],
    }
    os.replace(temp_pdf_path, final_pdf)
    meta_path.write_text(json.dumps(meta), encoding="utf-8")
    return meta


def render_page(
    doc_id: str,
    page_number: int,
    runtime_dir: Path = RUNTIME_DIR,
    timeout_seconds: float = WORKER_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    meta = load_document_meta(doc_id, runtime_dir)
    if page_number < 1 or page_number > int(meta["pageCount"]):
        raise PDFPageOutOfRangeError(
            f"Page {page_number} is outside 1..{meta['pageCount']}."
        )
    pdf_path, _ = _doc_paths(doc_id, runtime_dir)
    result = _run_worker(
        {
            "mode": "render",
            "pdfPath": str(pdf_path),
            "pageNumber": page_number,
        },
        timeout_seconds=timeout_seconds,
    )
    result["docId"] = doc_id
    result["pageCount"] = meta["pageCount"]
    return result


def crop_page(
    doc_id: str,
    page_number: int,
    box: list[float] | tuple[float, float, float, float],
    runtime_dir: Path = RUNTIME_DIR,
    timeout_seconds: float = WORKER_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    try:
        validated_box = list(validate_normalized_box(box))
    except ValueError as exc:
        raise PDFCropInvalidError(str(exc)) from exc

    meta = load_document_meta(doc_id, runtime_dir)
    if page_number < 1 or page_number > int(meta["pageCount"]):
        raise PDFPageOutOfRangeError(
            f"Page {page_number} is outside 1..{meta['pageCount']}."
        )
    pdf_path, _ = _doc_paths(doc_id, runtime_dir)
    result = _run_worker(
        {
            "mode": "crop",
            "pdfPath": str(pdf_path),
            "pageNumber": page_number,
            "box": validated_box,
        },
        timeout_seconds=timeout_seconds,
    )
    result["docId"] = doc_id
    return result


def assess_extracted_text(text: str) -> tuple[TextQuality, str | None]:
    """Flag empty, sparse, or garbled OCR text honestly instead of claiming success."""
    stripped = text.strip()
    if not stripped:
        return (
            "sparse_or_empty",
            "No selectable text was found on this page (it may be scanned).",
        )

    # Check garbled glyphs before the short-length check so short corrupted OCR is flagged properly.
    replacement_count = stripped.count("\ufffd")
    private_use_count = sum(1 for ch in stripped if 0xE000 <= ord(ch) <= 0xF8FF)
    control_count = sum(1 for ch in stripped if ord(ch) < 32 and ch not in "\n\r\t")
    bad_ratio = (replacement_count + private_use_count + control_count) / max(len(stripped), 1)
    if replacement_count >= 2 or bad_ratio > 0.03:
        return (
            "possible_garbled",
            "Warning: extracted text contains replacement or private-use characters; "
            "verify and correct manually.",
        )

    if len(stripped) < 12:
        return (
            "sparse_or_empty",
            "Very little selectable text was found on this page (it may be scanned).",
        )
    return ("text_present", None)


def _unlink_quietly(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


def _run_worker(request: dict[str, Any], timeout_seconds: float) -> dict[str, Any]:
    with _WORKER_LOCK:
        try:
            proc = subprocess.run(
                [sys.executable, str(Path(__file__).resolve()), "--worker"],
                input=json.dumps(request),
                text=True,
                capture_output=True,
                timeout=timeout_seconds,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise PDFTimeoutError(
                f"PDF processing timed out after {timeout_seconds:.0f}s."
            ) from exc

    if not proc.stdout.strip():
        raise PDFInvalidError(proc.stderr.strip()[:240] or "PDF worker produced no output.")
    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise PDFInvalidError("PDF worker returned unreadable output.") from exc

    if not payload.get("ok"):
        kind = payload.get("errorType", "invalid")
        message = str(payload.get("error", "PDF processing failed."))
        error_map = {
            "encrypted": PDFEncryptedError,
            "page_range": PDFPageOutOfRangeError,
            "crop_invalid": PDFCropInvalidError,
            "unsupported_layout": PDFUnsupportedLayoutError,
            "invalid": PDFInvalidError,
        }
        raise error_map.get(kind, PDFInvalidError)(message)

    return payload["result"]


def _compute_render_scale(width_pt: float, height_pt: float) -> float:
    if not (math.isfinite(width_pt) and math.isfinite(height_pt)) or width_pt <= 0 or height_pt <= 0:
        raise PDFUnsupportedLayoutError("Page dimensions are invalid or non-finite.")
    longer = max(width_pt, height_pt)
    shorter = min(width_pt, height_pt)
    if longer / shorter > MAX_ASPECT_RATIO:
        raise PDFUnsupportedLayoutError("Page aspect ratio exceeds supported study layout limits.")
    scale = TARGET_MAX_EDGE_PX / longer
    est_pixels = (width_pt * scale) * (height_pt * scale)
    if est_pixels > MAX_RENDER_PIXELS:
        scale *= math.sqrt(MAX_RENDER_PIXELS / est_pixels)
    return scale


def _bitmap_to_rgb_rows(bitmap: Any) -> tuple[int, int, list[bytes]]:
    """Extract top-to-bottom packed RGB rows from a pypdfium2 bitmap without Pillow."""
    width = int(bitmap.width)
    height = int(bitmap.height)
    stride = int(bitmap.stride)
    buf = bytes(bitmap.buffer)
    mode = str(bitmap.mode).upper()
    rows: list[bytes] = []

    if width * height > MAX_RENDER_PIXELS:
        raise PDFUnsupportedLayoutError("Rendered page exceeds pixel budget.")

    for y in range(height):
        row_start = y * stride
        if mode in ("BGRX", "BGRA"):
            row = bytearray(width * 3)
            src = buf[row_start : row_start + width * 4]
            row[0::3] = src[2::4]
            row[1::3] = src[1::4]
            row[2::3] = src[0::4]
            rows.append(bytes(row))
        elif mode == "BGR":
            row = bytearray(width * 3)
            src = buf[row_start : row_start + width * 3]
            row[0::3] = src[2::3]
            row[1::3] = src[1::3]
            row[2::3] = src[0::3]
            rows.append(bytes(row))
        elif mode in ("RGB",):
            rows.append(buf[row_start : row_start + width * 3])
        elif mode == "L":
            gray = buf[row_start : row_start + width]
            row = bytearray(width * 3)
            row[0::3] = gray
            row[1::3] = gray
            row[2::3] = gray
            rows.append(bytes(row))
        else:
            raise PDFUnsupportedLayoutError(f"Unsupported rendered bitmap mode: {mode}")
    return width, height, rows


def _encode_rgb_png(width: int, height: int, rgb_rows: list[bytes]) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(kind + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", crc)

    raw_scanlines = b"".join(b"\x00" + row for row in rgb_rows)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw_scanlines, level=3))
        + chunk(b"IEND", b"")
    )


def _clean_extracted_text(raw_text: str) -> str:
    cleaned = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    filtered = "".join(ch for ch in cleaned if ord(ch) >= 32 or ch in "\n\t")
    return filtered[:MAX_TEXT_CHARS]


def _worker_execute(req: dict[str, Any]) -> dict[str, Any]:
    import pypdfium2 as pdfium

    pdf_path = Path(req["pdfPath"])
    mode = req["mode"]

    try:
        pdf = pdfium.PdfDocument(str(pdf_path), password=None)
    except pdfium.PdfiumError as exc:
        err_text = str(exc).lower()
        if "password" in err_text or "encrypt" in err_text:
            return {"ok": False, "errorType": "encrypted", "error": "Encrypted or password-protected PDFs are not supported."}
        return {"ok": False, "errorType": "invalid", "error": f"Could not parse PDF: {exc}"}

    with closing(pdf):
        page_count = len(pdf)
        if page_count < 1 or page_count > MAX_PDF_PAGES:
            return {
                "ok": False,
                "errorType": "invalid",
                "error": f"PDF page count ({page_count}) must be between 1 and {MAX_PDF_PAGES}.",
            }

        if mode == "inspect":
            pages: list[dict[str, Any]] = []
            for idx in range(page_count):
                with closing(pdf[idx]) as page:
                    w_pt, h_pt = page.get_size()
                    _compute_render_scale(w_pt, h_pt)
                    pages.append(
                        {
                            "pageNumber": idx + 1,
                            "widthPt": round(float(w_pt), 2),
                            "heightPt": round(float(h_pt), 2),
                            "rotation": int(page.get_rotation()),
                        }
                    )
            return {"ok": True, "result": {"pageCount": page_count, "pages": pages}}

        page_number = int(req["pageNumber"])
        if page_number < 1 or page_number > page_count:
            return {
                "ok": False,
                "errorType": "page_range",
                "error": f"Page {page_number} is outside 1..{page_count}.",
            }

        with closing(pdf[page_number - 1]) as page:
            w_pt, h_pt = page.get_size()
            rotation = int(page.get_rotation())
            scale = _compute_render_scale(w_pt, h_pt)
            # PDFium applies the page's /Rotate upright when additional rotation is 0.
            bitmap = page.render(scale=scale, rotation=0)
            try:
                width_px, height_px, rows = _bitmap_to_rgb_rows(bitmap)
            finally:
                bitmap.close()

            if mode == "render":
                with closing(page.get_textpage()) as tp:
                    extracted = _clean_extracted_text(tp.get_text_range())
                quality, warning = assess_extracted_text(extracted)
                png_bytes = _encode_rgb_png(width_px, height_px, rows)
                return {
                    "ok": True,
                    "result": {
                        "pageNumber": page_number,
                        "widthPx": width_px,
                        "heightPx": height_px,
                        "rotation": rotation,
                        "imageBase64": base64.b64encode(png_bytes).decode("ascii"),
                        "extractedText": extracted,
                        "textQuality": quality,
                        "textWarning": warning,
                    },
                }

            if mode == "crop":
                x, y, w, h = req["box"]
                left = max(0, min(width_px - 1, int(round(x * width_px))))
                top = max(0, min(height_px - 1, int(round(y * height_px))))
                right = max(left, min(width_px, int(round((x + w) * width_px))))
                bottom = max(top, min(height_px, int(round((y + h) * height_px))))
                crop_w = right - left
                crop_h = bottom - top
                if crop_w < MIN_CROP_PX or crop_h < MIN_CROP_PX:
                    return {
                        "ok": False,
                        "errorType": "crop_invalid",
                        "error": f"Crop area ({crop_w}x{crop_h} px) must be at least {MIN_CROP_PX}x{MIN_CROP_PX} px.",
                    }
                cropped_rows = [row[left * 3 : right * 3] for row in rows[top:bottom]]
                png_bytes = _encode_rgb_png(crop_w, crop_h, cropped_rows)
                return {
                    "ok": True,
                    "result": {
                        "pageNumber": page_number,
                        "box": [x, y, w, h],
                        "pageWidth": width_px,
                        "pageHeight": height_px,
                        "cropWidth": crop_w,
                        "cropHeight": crop_h,
                        "imageBase64": base64.b64encode(png_bytes).decode("ascii"),
                    },
                }

    return {"ok": False, "errorType": "invalid", "error": f"Unknown worker mode '{mode}'."}


def _worker_main() -> int:
    try:
        req = json.loads(sys.stdin.read())
        result = _worker_execute(req)
    except PDFUnsupportedLayoutError as exc:
        result = {"ok": False, "errorType": "unsupported_layout", "error": str(exc)}
    except Exception as exc:
        result = {"ok": False, "errorType": "invalid", "error": str(exc)}
    sys.stdout.write(json.dumps(result))
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Isolated PDFium worker process.")
    parser.add_argument("--worker", action="store_true")
    parsed = parser.parse_args()
    if parsed.worker:
        raise SystemExit(_worker_main())
    raise SystemExit("Use --worker via backend/pdf.py functions.")
