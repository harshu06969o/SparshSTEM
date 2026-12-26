"""Optional Marker/Surya subprocess adapter with safe parsing, normalization, and heuristics."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from collections.abc import Callable
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from checks import is_finite_number

BACKEND_DIR = Path(__file__).resolve().parent
DEFAULT_OCR_TIMEOUT_SECONDS = 120.0
MAX_OCR_TIMEOUT_SECONDS = 300.0
MAX_OCR_JSON_BYTES = 4 * 1024 * 1024
MAX_OCR_BLOCKS = 250
MAX_OCR_TEXT_CHARS = 40_000

ExtractionMethod = Literal[
    "native_pdf",
    "marker_surya_local",
    "manual_transcription",
    "unavailable",
]
OCRStatus = Literal["ok", "unavailable", "timeout", "invalid_output", "failed"]

HEURISTIC_DISCLAIMER = (
    "These flags are heuristics only — they cannot prove extraction accuracy. "
    "Compare every Hindi label, decimal point, power, and unit against the original PDF page."
)

# Heuristic patterns for NCERT Class 10 Hindi Science (Vidyut) OCR review.
DEVANAGARI_MATRAS = frozenset(chr(code) for code in range(0x093E, 0x094D))
DEVANAGARI_HALANT = "\u094d"
DEVANAGARI_CONSONANT_RE = re.compile(r"[\u0915-\u0939\u0958-\u095f]")
SPACED_DECIMAL_RE = re.compile(r"(?:\d\s+\.\s*\d|\d\s*\.\s+\d)")
LEADING_DOT_DECIMAL_RE = re.compile(r"(?:^|[\s=:(])\.\d+")
SUSPICIOUS_POWER_RE = re.compile(
    r"(?:\b10\s*(?:\^|\?|\ufffd)\s*[-+]?\s*\d+|\b(?:m/s|cm|mm)2\b|\b10\s+[-−]\d+)",
    re.IGNORECASE,
)
ASSIGNED_NUMBER_RE = re.compile(
    r"(?:प्रतिरोध|धारा|विभवांतर|शक्ति|ऊर्जा|(?<![A-Za-z])[RIVPW])\s*(?:=|:|है)\s*(-?\d+(?:\.\d+)?)(?![\d.])(\s*[^\s,;।)]*)",
    re.IGNORECASE,
)
KNOWN_UNITS_RE = re.compile(
    r"^(?:Ω|ohm|ohms|ओम|V|volt|volts|वोल्ट|A|amp|amps|एम्पियर|W|watt|watts|वाट|J|joule|जूल|kWh|s|sec|सेकंड|C|कूलॉम|m|cm|mm|Ωm|Ω·m)",
    re.IGNORECASE,
)


class _TextExtractor(HTMLParser):
    """Strip HTML tags safely from Marker JSON blocks so raw markup never enters UI."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._chunks: list[str] = []

    def handle_data(self, data: str) -> None:
        self._chunks.append(data)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() in ("br", "p", "div", "li", "tr"):
            self._chunks.append("\n")

    def get_text(self) -> str:
        joined = "".join(self._chunks)
        cleaned = re.sub(r"[ \t]+", " ", joined)
        cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
        return cleaned.strip()


class OCRFlag(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str
    severity: Literal["warning", "error"]
    message: str
    sample: str = ""


class OCRBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    blockType: str
    text: str
    # Normalized once relative to page dimensions: [x, y, width, height] in [0, 1].
    box: tuple[float, float, float, float]
    pageNumber: int = Field(ge=1)
    extractionMethod: ExtractionMethod


class OCRPageResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: OCRStatus
    extractionMethod: ExtractionMethod
    pageNumber: int = Field(ge=1)
    elapsedSeconds: float = 0.0
    blocks: list[OCRBlock] = Field(default_factory=list)
    combinedText: str = ""
    flags: list[OCRFlag] = Field(default_factory=list)
    heuristicNote: str = HEURISTIC_DISCLAIMER
    message: str | None = None


def strip_html_to_plain_text(raw: str) -> str:
    parser = _TextExtractor()
    parser.feed(raw or "")
    parser.close()
    return parser.get_text()


def resolve_marker_executable(explicit_path: Path | None = None) -> Path | None:
    """Find optional marker_single inside backend/.venv-ocr (or explicit env) without altering FastAPI."""
    candidates: list[Path] = []
    if explicit_path is not None:
        candidates.append(explicit_path)
    env_exe = os.environ.get("MARKER_SINGLE_PATH", "").strip()
    if env_exe:
        candidates.append(Path(env_exe))
    candidates.extend(
        [
            BACKEND_DIR / ".venv-ocr" / "Scripts" / "marker_single.exe",
            BACKEND_DIR / ".venv-ocr" / "bin" / "marker_single",
        ]
    )
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def analyze_extraction_heuristics(text: str) -> list[OCRFlag]:
    """Flag common Hindi/science OCR defects as non-authoritative review hints."""
    flags: list[OCRFlag] = []
    if not text.strip():
        flags.append(
            OCRFlag(
                code="empty_text",
                severity="warning",
                message="No text extracted; confirm manually from the original PDF page.",
            )
        )
        return flags

    if "\ufffd" in text:
        flags.append(
            OCRFlag(
                code="replacement_char",
                severity="error",
                message="Contains replacement character (U+FFFD); likely corrupted glyph or font map.",
                sample="\ufffd",
            )
        )

    private_use = [ch for ch in text if 0xE000 <= ord(ch) <= 0xF8FF]
    if private_use:
        flags.append(
            OCRFlag(
                code="broken_devanagari",
                severity="warning",
                message="Contains private-use glyphs often produced by broken legacy Hindi fonts.",
                sample=f"{len(private_use)} glyph(s)",
            )
        )

    # Flag isolated Devanagari vowel matras at word start or orphaned halants without a consonant.
    for idx, ch in enumerate(text):
        prev = text[idx - 1] if idx > 0 else " "
        nxt = text[idx + 1] if idx + 1 < len(text) else " "
        if ch in DEVANAGARI_MATRAS and (prev.isspace() or prev in "([{\"'।,;:"):
            flags.append(
                OCRFlag(
                    code="broken_devanagari",
                    severity="warning",
                    message="Isolated Devanagari matra detected; check syllable ordering visually.",
                    sample=text[max(0, idx - 2) : idx + 4].strip(),
                )
            )
            break
        if ch == DEVANAGARI_HALANT and (
            prev.isspace() or (not nxt.isspace() and not DEVANAGARI_CONSONANT_RE.match(nxt) and nxt not in "।,;:)\"'")
        ):
            flags.append(
                OCRFlag(
                    code="broken_devanagari",
                    severity="warning",
                    message="Possible orphaned Devanagari halant (्); verify word visually.",
                    sample=text[max(0, idx - 3) : idx + 3].strip(),
                )
            )
            break

    spaced_dec = SPACED_DECIMAL_RE.search(text)
    if spaced_dec:
        flags.append(
            OCRFlag(
                code="suspicious_decimal",
                severity="warning",
                message="Spaced decimal point detected; verify exact numeric value.",
                sample=spaced_dec.group(0),
            )
        )
    else:
        leading_dec = LEADING_DOT_DECIMAL_RE.search(text)
        if leading_dec:
            flags.append(
                OCRFlag(
                    code="suspicious_decimal",
                    severity="warning",
                    message="Decimal without leading zero detected; verify digit before decimal point.",
                    sample=leading_dec.group(0).strip(),
                )
            )

    power_match = SUSPICIOUS_POWER_RE.search(text)
    if power_match:
        flags.append(
            OCRFlag(
                code="suspicious_exponent",
                severity="warning",
                message="Possible flattened power/exponent (e.g. 10^-3 or m/s2); check superscript visually.",
                sample=power_match.group(0),
            )
        )

    for match in ASSIGNED_NUMBER_RE.finditer(text):
        trailing = (match.group(2) or "").strip()
        if not trailing or not KNOWN_UNITS_RE.match(trailing):
            flags.append(
                OCRFlag(
                    code="missing_unit",
                    severity="warning",
                    message="Electrical value may be missing a unit (Ω, V, A, W); verify against the page.",
                    sample=match.group(0).strip(),
                )
            )
            break

    return flags


def _extract_bbox_from_node(node: dict[str, Any]) -> tuple[float, float, float, float] | None:
    raw_bbox = node.get("bbox")
    if isinstance(raw_bbox, (list, tuple)) and len(raw_bbox) == 4:
        if all(is_finite_number(v) for v in raw_bbox):
            return tuple(float(v) for v in raw_bbox)  # type: ignore[return-value]
    polygon = node.get("polygon")
    if isinstance(polygon, list) and polygon:
        xs: list[float] = []
        ys: list[float] = []
        for pt in polygon:
            if isinstance(pt, (list, tuple)) and len(pt) == 2 and all(is_finite_number(v) for v in pt):
                xs.append(float(pt[0]))
                ys.append(float(pt[1]))
        if xs and ys:
            return (min(xs), min(ys), max(xs), max(ys))
    return None


def _normalize_bbox_once(
    raw_box: tuple[float, float, float, float],
    page_box: tuple[float, float, float, float],
) -> tuple[float, float, float, float] | None:
    px0, py0, px1, py1 = page_box
    pw = px1 - px0
    ph = py1 - py0
    if pw <= 0 or ph <= 0:
        return None
    x0, y0, x1, y1 = raw_box
    nx = max(0.0, min(1.0, (x0 - px0) / pw))
    ny = max(0.0, min(1.0, (y0 - py0) / ph))
    nx1 = max(nx, min(1.0, (x1 - px0) / pw))
    ny1 = max(ny, min(1.0, (y1 - py0) / ph))
    nw = round(nx1 - nx, 6)
    nh = round(ny1 - ny, 6)
    if nw <= 0 or nh <= 0:
        return None
    return (round(nx, 6), round(ny, 6), nw, nh)


def parse_marker_json_page(
    raw_json_bytes: bytes,
    page_number: int,
) -> tuple[list[OCRBlock], str]:
    """Parse Marker JSON tree into verified plain-text blocks normalized once to [0, 1]."""
    if len(raw_json_bytes) > MAX_OCR_JSON_BYTES:
        raise ValueError(f"Marker JSON output exceeds {MAX_OCR_JSON_BYTES} byte limit.")
    payload = json.loads(raw_json_bytes.decode("utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("Marker JSON root must be an object.")

    page_nodes = payload.get("children")
    if not isinstance(page_nodes, list) or not page_nodes:
        raise ValueError("Marker JSON is missing a non-empty 'children' page list.")

    # Pick the matching 0-indexed page when available, else the single returned page node.
    target_page: dict[str, Any] | None = None
    target_idx = page_number - 1
    for node in page_nodes:
        if not isinstance(node, dict):
            continue
        node_id = str(node.get("id", ""))
        if node_id.startswith(f"/page/{target_idx}/") or node_id == f"/page/{target_idx}":
            target_page = node
            break
    if target_page is None:
        if len(page_nodes) == 1 and isinstance(page_nodes[0], dict):
            target_page = page_nodes[0]
        else:
            raise ValueError(f"Marker JSON did not contain page {page_number}.")

    page_bbox = _extract_bbox_from_node(target_page)
    if page_bbox is None:
        raise ValueError("Marker page node is missing a valid numeric bbox.")

    blocks: list[OCRBlock] = []
    text_parts: list[str] = []

    def walk(node: dict[str, Any], counter: list[int]) -> None:
        if len(blocks) >= MAX_OCR_BLOCKS:
            return
        children = node.get("children")
        block_type = str(node.get("block_type") or "Unknown")
        raw_content = node.get("html") if isinstance(node.get("html"), str) else node.get("text")
        plain = strip_html_to_plain_text(raw_content) if isinstance(raw_content, str) else ""

        if isinstance(children, list) and children and block_type in ("Page", "Document"):
            for child in children:
                if isinstance(child, dict):
                    walk(child, counter)
            return

        if plain:
            raw_box = _extract_bbox_from_node(node)
            norm = _normalize_bbox_once(raw_box, page_bbox) if raw_box else None
            if norm is not None:
                counter[0] += 1
                blocks.append(
                    OCRBlock(
                        id=str(node.get("id") or f"p{page_number}_b{counter[0]}"),
                        blockType=block_type,
                        text=plain[:2000],
                        box=norm,
                        pageNumber=page_number,
                        extractionMethod="marker_surya_local",
                    )
                )
                text_parts.append(plain)
        elif isinstance(children, list):
            for child in children:
                if isinstance(child, dict):
                    walk(child, counter)

    walk(target_page, [0])
    combined = "\n".join(text_parts)[:MAX_OCR_TEXT_CHARS]
    return blocks, combined


def _default_subprocess_runner(
    cmd: list[str],
    timeout_seconds: float,
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        shell=False,
        text=True,
        capture_output=True,
        timeout=timeout_seconds,
        check=False,
    )


def run_marker_ocr_for_page(
    pdf_path: Path,
    page_number: int,
    executable_path: Path | None = None,
    timeout_seconds: float = DEFAULT_OCR_TIMEOUT_SECONDS,
    runner: Callable[[list[str], float], subprocess.CompletedProcess[str]] | None = None,
) -> OCRPageResult:
    """Run optional local marker_single for one PDF page inside a bounded subprocess."""
    if page_number < 1:
        raise ValueError("page_number must be >= 1.")
    bounded_timeout = max(1.0, min(float(timeout_seconds), MAX_OCR_TIMEOUT_SECONDS))

    if runner is None:
        exe = resolve_marker_executable(executable_path)
        if exe is None:
            return OCRPageResult(
                status="unavailable",
                extractionMethod="unavailable",
                pageNumber=page_number,
                message=(
                    "Optional Marker + Surya environment (backend/.venv-ocr) is not installed. "
                    "Use confirmed manual transcription; the original crop will still be sent to local vision."
                ),
            )
    else:
        exe = executable_path or Path("marker_single")

    started = time.monotonic()
    temp_dir = Path(tempfile.mkdtemp(prefix="sparsh_ocr_"))
    try:
        # Marker CLI expects a 0-indexed page number for --page_range.
        cmd = [
            str(exe),
            str(pdf_path),
            "--output_format",
            "json",
            "--page_range",
            str(page_number - 1),
            "--output_dir",
            str(temp_dir),
        ]
        exec_fn = _default_subprocess_runner if runner is None else runner
        try:
            proc = exec_fn(cmd, bounded_timeout)
        except FileNotFoundError:
            return OCRPageResult(
                status="unavailable",
                extractionMethod="unavailable",
                pageNumber=page_number,
                elapsedSeconds=round(time.monotonic() - started, 3),
                message="Marker executable was not found. Use confirmed manual transcription.",
            )
        except subprocess.TimeoutExpired:
            return OCRPageResult(
                status="timeout",
                extractionMethod="unavailable",
                pageNumber=page_number,
                elapsedSeconds=round(time.monotonic() - started, 3),
                message=f"Optional Marker + Surya OCR timed out after {bounded_timeout:.0f}s.",
            )

        elapsed = round(time.monotonic() - started, 3)
        if proc.returncode != 0:
            err_snippet = (proc.stderr or "").strip()[:240]
            return OCRPageResult(
                status="failed",
                extractionMethod="unavailable",
                pageNumber=page_number,
                elapsedSeconds=elapsed,
                message=err_snippet or f"Marker exited with code {proc.returncode}.",
            )

        json_files = sorted(temp_dir.rglob("*.json"))
        if not json_files:
            return OCRPageResult(
                status="invalid_output",
                extractionMethod="unavailable",
                pageNumber=page_number,
                elapsedSeconds=elapsed,
                message="Marker finished without writing a JSON layout file.",
            )

        try:
            blocks, combined_text = parse_marker_json_page(
                json_files[0].read_bytes(),
                page_number=page_number,
            )
        except (OSError, UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
            return OCRPageResult(
                status="invalid_output",
                extractionMethod="unavailable",
                pageNumber=page_number,
                elapsedSeconds=elapsed,
                message=f"Marker JSON could not be validated: {exc}",
            )

        return OCRPageResult(
            status="ok",
            extractionMethod="marker_surya_local",
            pageNumber=page_number,
            elapsedSeconds=elapsed,
            blocks=blocks,
            combinedText=combined_text,
            flags=analyze_extraction_heuristics(combined_text),
            message=None,
        )
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)
