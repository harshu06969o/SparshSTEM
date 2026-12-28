"""SQLite review draft store and immutable versioned lesson pack registry."""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import secrets
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ai import normalize_context_text, read_png_dimensions
from checks import check_review_content, evaluate_simple_loop_eligibility, is_stable_id
from models import LessonPack, PackSummary
from speech import (
    AUDIO_STAGING_SUBDIR,
    MIME_TO_EXT,
    SUPPORTED_HINDI_LANGUAGE,
    compute_audio_coverage,
    detect_technical_words_and_units,
    extract_review_audio_targets,
    hash_spoken_text,
    validate_audio_bytes,
)

RUNTIME_DIR = Path(__file__).resolve().parent / "runtime"
DB_PATH = RUNTIME_DIR / "sparshstem.db"
PUBLISHED_ASSETS_SUBDIR = "published"
PRIVATE_CACHE_SUBDIR = "draft_cache"
MAX_PUBLISHED_ASSET_BYTES = 4 * 1024 * 1024
MAX_DRAFT_CACHE_ENTRIES = 32
MAX_DRAFT_CACHE_TOTAL_BYTES = 16 * 1024 * 1024
FAULT_DEMO_ID = "fault_demo_bad_link"
ALLOWED_ROLES = frozenset({"teacher_reviewer", "content_author", "presenter"})


class StoreError(RuntimeError):
    """Base error for SQLite review and publication persistence."""


class ReviewNotFoundError(StoreError):
    """Raised when a review draft ID does not exist."""


class PackNotFoundError(StoreError):
    """Raised when a published pack, version, or allowlisted asset does not exist."""


class RevisionConflictError(StoreError):
    """Raised when an edit or publish targets an outdated revision number."""

    def __init__(self, message: str, current_revision: int) -> None:
        super().__init__(message)
        self.current_revision = current_revision


class PublishBlockedError(StoreError):
    """Raised when validation errors, unresolved items, or missing confirmations block publish."""

    def __init__(self, message: str, validation: dict[str, Any]) -> None:
        super().__init__(message)
        self.validation = validation


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _connect(db_path: Path) -> sqlite3.Connection:
    # One fresh connection per operation avoids sharing sqlite3 connections across threads.
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: Path = DB_PATH) -> None:
    with closing(_connect(db_path)) as conn:
        with conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS review_drafts (
                    draft_id TEXT PRIMARY KEY,
                    provenance TEXT NOT NULL,
                    status TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    source_json TEXT NOT NULL,
                    content_json TEXT NOT NULL,
                    approval_json TEXT,
                    audio_valid INTEGER NOT NULL DEFAULT 0,
                    questions_valid INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS review_history (
                    history_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    draft_id TEXT NOT NULL REFERENCES review_drafts(draft_id) ON DELETE CASCADE,
                    revision INTEGER NOT NULL,
                    action TEXT NOT NULL,
                    actor_role TEXT NOT NULL,
                    timestamp TEXT NOT NULL,
                    before_json TEXT,
                    after_json TEXT NOT NULL,
                    summary TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS published_packs (
                    pack_id TEXT PRIMARY KEY,
                    draft_id TEXT NOT NULL UNIQUE,
                    latest_version INTEGER NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS published_versions (
                    pack_id TEXT NOT NULL REFERENCES published_packs(pack_id) ON DELETE CASCADE,
                    version INTEGER NOT NULL,
                    schema_version TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    pack_json TEXT NOT NULL,
                    asset_manifest_json TEXT NOT NULL,
                    PRIMARY KEY (pack_id, version)
                );

                CREATE TABLE IF NOT EXISTS published_assets (
                    pack_id TEXT NOT NULL,
                    version INTEGER NOT NULL,
                    asset_id TEXT NOT NULL,
                    media_type TEXT NOT NULL,
                    sha256 TEXT NOT NULL,
                    storage_rel TEXT NOT NULL,
                    PRIMARY KEY (pack_id, version, asset_id),
                    FOREIGN KEY (pack_id, version)
                        REFERENCES published_versions(pack_id, version)
                        ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS draft_cache (
                    cache_key TEXT PRIMARY KEY,
                    source_doc_id TEXT NOT NULL,
                    source_page INTEGER NOT NULL,
                    edition TEXT NOT NULL,
                    crop_box_json TEXT NOT NULL,
                    image_digest TEXT NOT NULL,
                    normalized_context TEXT NOT NULL,
                    language TEXT NOT NULL,
                    model_tag TEXT NOT NULL,
                    model_digest TEXT,
                    model_digest_source TEXT NOT NULL,
                    prompt_version TEXT NOT NULL,
                    schema_version TEXT NOT NULL,
                    generated_at TEXT NOT NULL,
                    last_accessed_at TEXT NOT NULL,
                    record_json TEXT NOT NULL,
                    derived_asset_rel TEXT,
                    size_bytes INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS audio_clips (
                    clip_record_id TEXT PRIMARY KEY,
                    draft_id TEXT NOT NULL,
                    clip_id TEXT NOT NULL,
                    section TEXT NOT NULL,
                    essential INTEGER NOT NULL DEFAULT 1,
                    text_hash TEXT NOT NULL,
                    dedup_key TEXT NOT NULL,
                    text_preview TEXT NOT NULL,
                    source_type TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    model TEXT,
                    speaker TEXT,
                    language TEXT NOT NULL,
                    media_type TEXT NOT NULL,
                    byte_length INTEGER NOT NULL,
                    sha256 TEXT NOT NULL,
                    storage_rel TEXT NOT NULL,
                    review_status TEXT NOT NULL,
                    permitted INTEGER NOT NULL DEFAULT 0,
                    technical_terms_json TEXT NOT NULL,
                    paid_chars INTEGER NOT NULL DEFAULT 0,
                    provider_request_id TEXT,
                    actor_role TEXT NOT NULL,
                    note TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS chapter_jobs (
                    job_id TEXT PRIMARY KEY,
                    doc_id TEXT NOT NULL,
                    title_hi TEXT NOT NULL,
                    title_en TEXT NOT NULL,
                    total_pages INTEGER NOT NULL,
                    pages_examined_json TEXT NOT NULL,
                    educator_expected_elements INTEGER NOT NULL DEFAULT 0,
                    review_minutes REAL NOT NULL DEFAULT 0,
                    missing_notes_json TEXT NOT NULL,
                    published_pack_id TEXT,
                    latest_version INTEGER,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS chapter_queue_items (
                    region_id TEXT PRIMARY KEY,
                    job_id TEXT NOT NULL REFERENCES chapter_jobs(job_id) ON DELETE CASCADE,
                    page_number INTEGER NOT NULL,
                    kind TEXT NOT NULL,
                    title_hi TEXT NOT NULL,
                    box_json TEXT NOT NULL,
                    reading_order INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    error_detail TEXT,
                    content_hash TEXT NOT NULL,
                    reused_from_region_id TEXT,
                    extracted_hint TEXT NOT NULL DEFAULT '',
                    payload_json TEXT,
                    updated_at TEXT NOT NULL
                );
                """
            )


def _normalize_role(role: str) -> str:
    cleaned = role.strip()
    return cleaned if cleaned in ALLOWED_ROLES else "teacher_reviewer"


def _get_publication_info(conn: sqlite3.Connection, draft_id: str) -> dict[str, Any] | None:
    pack_row = conn.execute(
        "SELECT pack_id, latest_version, created_at, updated_at FROM published_packs WHERE draft_id = ?",
        (draft_id,),
    ).fetchone()
    if pack_row is None:
        return None
    pack_id = pack_row["pack_id"]
    latest_version = int(pack_row["latest_version"])
    versions = _read_version_list(conn, pack_id, latest_version)
    return {
        "packId": pack_id,
        "latestVersion": latest_version,
        "createdAt": pack_row["created_at"],
        "updatedAt": pack_row["updated_at"],
        "versions": versions,
    }


def _read_version_list(
    conn: sqlite3.Connection, pack_id: str, latest_version: int
) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT version, schema_version, created_at, pack_json, asset_manifest_json
        FROM published_versions
        WHERE pack_id = ?
        ORDER BY version DESC
        """,
        (pack_id,),
    ).fetchall()
    items: list[dict[str, Any]] = []
    for row in rows:
        ver = int(row["version"])
        parsed_pack = json.loads(row["pack_json"])
        manifest = json.loads(row["asset_manifest_json"])
        items.append(
            {
                "version": ver,
                "versionTag": parsed_pack["version"],
                "schemaVersion": row["schema_version"],
                "createdAt": row["created_at"],
                "provenance": parsed_pack["provenance"],
                "isLatest": ver == latest_version,
                "partCount": len(parsed_pack["diagram"]["parts"]),
                "assetCount": len(manifest),
            }
        )
    return items


def _row_to_detail(conn: sqlite3.Connection, row: sqlite3.Row) -> dict[str, Any]:
    source = json.loads(row["source_json"])
    content = json.loads(row["content_json"])
    approval = json.loads(row["approval_json"]) if row["approval_json"] else None
    allowed_refs = source.get("allowedEvidenceRefs")
    validation = check_review_content(content, allowed_evidence_refs=allowed_refs)

    history_rows = conn.execute(
        """
        SELECT history_id, revision, action, actor_role, timestamp, before_json, after_json, summary
        FROM review_history
        WHERE draft_id = ?
        ORDER BY revision DESC, history_id DESC
        """,
        (row["draft_id"],),
    ).fetchall()

    history = [
        {
            "historyId": h["history_id"],
            "revision": h["revision"],
            "action": h["action"],
            "actorRole": h["actor_role"],
            "timestamp": h["timestamp"],
            "before": json.loads(h["before_json"]) if h["before_json"] else None,
            "after": json.loads(h["after_json"]),
            "summary": h["summary"],
        }
        for h in history_rows
    ]

    return {
        "draftId": row["draft_id"],
        "provenance": row["provenance"],
        "status": row["status"],
        "revision": row["revision"],
        "source": source,
        "content": content,
        "approval": approval,
        "audioValid": bool(row["audio_valid"]),
        "questionsValid": bool(row["questions_valid"]),
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "validation": validation,
        "history": history,
        "publication": _get_publication_info(conn, row["draft_id"]),
    }


def list_reviews(db_path: Path = DB_PATH) -> list[dict[str, Any]]:
    init_db(db_path)
    with closing(_connect(db_path)) as conn:
        rows = conn.execute(
            """
            SELECT draft_id, provenance, status, revision, source_json, content_json, updated_at
            FROM review_drafts
            ORDER BY updated_at DESC
            """
        ).fetchall()
        summaries: list[dict[str, Any]] = []
        for row in rows:
            content = json.loads(row["content_json"])
            source = json.loads(row["source_json"])
            summaries.append(
                {
                    "draftId": row["draft_id"],
                    "provenance": row["provenance"],
                    "status": row["status"],
                    "revision": row["revision"],
                    "title": content.get("overviewHi", "")[:80],
                    "figureRef": source.get("figureRef", ""),
                    "partCount": len(content.get("parts") or []),
                    "unresolvedCount": len(content.get("unresolvedItems") or []),
                    "updatedAt": row["updated_at"],
                }
            )
        return summaries


def get_review(draft_id: str, db_path: Path = DB_PATH) -> dict[str, Any]:
    if not is_stable_id(draft_id):
        raise ReviewNotFoundError("Invalid draft ID.")
    init_db(db_path)
    with closing(_connect(db_path)) as conn:
        row = conn.execute(
            "SELECT * FROM review_drafts WHERE draft_id = ?",
            (draft_id,),
        ).fetchone()
        if row is None:
            raise ReviewNotFoundError(f"Review draft '{draft_id}' not found.")
        return _row_to_detail(conn, row)


def create_review_draft(
    draft_id: str,
    provenance: str,
    source_meta: dict[str, Any],
    content: dict[str, Any],
    actor_role: str = "content_author",
    summary: str = "Created unreviewed draft snapshot.",
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    if not is_stable_id(draft_id):
        raise ValueError("draft_id must be a language-independent ASCII ID.")
    init_db(db_path)
    role = _normalize_role(actor_role)
    now = _utc_now_iso()
    source_json = json.dumps(source_meta, ensure_ascii=False)
    content_json = json.dumps(content, ensure_ascii=False)

    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        try:
            existing = conn.execute(
                "SELECT * FROM review_drafts WHERE draft_id = ?",
                (draft_id,),
            ).fetchone()
            if existing is not None:
                detail = _row_to_detail(conn, existing)
                conn.commit()
                return detail

            conn.execute(
                """
                INSERT INTO review_drafts (
                    draft_id, provenance, status, revision, source_json,
                    content_json, approval_json, audio_valid, questions_valid,
                    created_at, updated_at
                ) VALUES (?, ?, 'needs_review', 1, ?, ?, NULL, 0, 0, ?, ?)
                """,
                (draft_id, provenance, source_json, content_json, now, now),
            )
            conn.execute(
                """
                INSERT INTO review_history (
                    draft_id, revision, action, actor_role, timestamp,
                    before_json, after_json, summary
                ) VALUES (?, 1, 'created', ?, ?, NULL, ?, ?)
                """,
                (draft_id, role, now, content_json, summary),
            )
            row = conn.execute(
                "SELECT * FROM review_drafts WHERE draft_id = ?",
                (draft_id,),
            ).fetchone()
            detail = _row_to_detail(conn, row)
            conn.commit()
            return detail
        except Exception:
            conn.rollback()
            raise


def save_review_revision(
    draft_id: str,
    expected_revision: int,
    content: dict[str, Any],
    actor_role: str,
    summary: str = "Edited draft content.",
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    """Save a new revision with optimistic lock; invalidate approval, audio, and questions."""
    if not is_stable_id(draft_id):
        raise ReviewNotFoundError("Invalid draft ID.")
    init_db(db_path)
    role = _normalize_role(actor_role)
    now = _utc_now_iso()
    after_json = json.dumps(content, ensure_ascii=False)

    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        try:
            row = conn.execute(
                "SELECT * FROM review_drafts WHERE draft_id = ?",
                (draft_id,),
            ).fetchone()
            if row is None:
                raise ReviewNotFoundError(f"Review draft '{draft_id}' not found.")

            current_rev = int(row["revision"])
            if current_rev != expected_revision:
                raise RevisionConflictError(
                    f"Revision conflict: expected {expected_revision}, but server has revision {current_rev}. Reload before saving.",
                    current_revision=current_rev,
                )

            next_rev = current_rev + 1
            before_json = row["content_json"]
            had_approval = row["approval_json"] is not None
            next_provenance = (
                "previously_generated_draft"
                if row["provenance"] == "reviewed_pack"
                else row["provenance"]
            )

            # Any content edit invalidates previous approval, audio clips, and questions.
            conn.execute(
                """
                UPDATE review_drafts
                SET provenance = ?,
                    status = 'needs_review',
                    revision = ?,
                    content_json = ?,
                    approval_json = NULL,
                    audio_valid = 0,
                    questions_valid = 0,
                    updated_at = ?
                WHERE draft_id = ?
                """,
                (next_provenance, next_rev, after_json, now, draft_id),
            )
            # Invalidate only staged audio clips whose spoken text hash changed.
            new_targets = extract_review_audio_targets(content)
            target_hashes = {t["clipId"]: t["textHash"] for t in new_targets}
            clip_rows = conn.execute(
                "SELECT clip_record_id, clip_id, text_hash, review_status FROM audio_clips WHERE draft_id = ?",
                (draft_id,),
            ).fetchall()
            for clip_row in clip_rows:
                expected_hash = target_hashes.get(clip_row["clip_id"])
                if expected_hash != clip_row["text_hash"] and clip_row["review_status"] != "invalidated":
                    conn.execute(
                        """
                        UPDATE audio_clips
                        SET review_status = 'invalidated',
                            permitted = 0,
                            note = 'Phrase changed in review editor; re-record or re-synthesize required.',
                            updated_at = ?
                        WHERE clip_record_id = ?
                        """,
                        (now, clip_row["clip_record_id"]),
                    )
            action = "invalidated" if had_approval else "edited"
            note = summary.strip() or (
                "Edited previously approved content; approval, audio, and questions invalidated."
                if had_approval
                else "Edited draft content."
            )
            conn.execute(
                """
                INSERT INTO review_history (
                    draft_id, revision, action, actor_role, timestamp,
                    before_json, after_json, summary
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (draft_id, next_rev, action, role, now, before_json, after_json, note),
            )
            updated = conn.execute(
                "SELECT * FROM review_drafts WHERE draft_id = ?",
                (draft_id,),
            ).fetchone()
            detail = _row_to_detail(conn, updated)
            conn.commit()
            return detail
        except Exception:
            conn.rollback()
            raise


def _derive_published_traversal(
    parts: list[dict[str, Any]],
    connections: list[dict[str, Any]],
    is_simple_loop: bool,
) -> list[str]:
    part_ids = [p["id"] for p in parts]
    adjacency: dict[str, list[str]] = {pid: [] for pid in part_ids}
    for conn in connections:
        src = conn["fromId"]
        dst = conn["toId"]
        if src in adjacency and dst in adjacency and src != dst:
            adjacency[src].append(dst)
            adjacency[dst].append(src)

    # Start simple series loops at the cell so learners trace cell -> key -> bulb -> ammeter.
    start_id = part_ids[0]
    if is_simple_loop:
        cell = next((p for p in parts if p["kind"] == "cell"), None)
        if cell is not None:
            start_id = cell["id"]

    visited: set[str] = set()
    order: list[str] = []

    def walk(node_id: str) -> None:
        visited.add(node_id)
        order.append(node_id)
        for neighbor_id in adjacency.get(node_id, []):
            if neighbor_id not in visited:
                walk(neighbor_id)

    walk(start_id)
    for pid in sorted(part_ids):
        if pid not in visited:
            order.append(pid)
            visited.add(pid)
    return order


def _stage_display_artwork(
    source: dict[str, Any],
    runtime_dir: Path,
) -> tuple[dict[str, Any], Path] | None:
    raw_b64 = source.get("cropImageBase64")
    if not isinstance(raw_b64, str) or not raw_b64.strip():
        return None
    try:
        png_bytes = base64.b64decode(raw_b64.strip(), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise PublishBlockedError(
            "Display artwork is not valid base64 PNG data.",
            validation={"issues": [], "blockingCount": 1, "canPublish": False},
        ) from exc
    if len(png_bytes) == 0 or len(png_bytes) > MAX_PUBLISHED_ASSET_BYTES:
        raise PublishBlockedError(
            "Display artwork exceeds the 4 MiB published asset limit.",
            validation={"issues": [], "blockingCount": 1, "canPublish": False},
        )
    try:
        read_png_dimensions(png_bytes)
    except ValueError as exc:
        raise PublishBlockedError(
            f"Display artwork rejected: {exc}",
            validation={"issues": [], "blockingCount": 1, "canPublish": False},
        ) from exc

    asset_id = f"asset_{secrets.token_hex(8)}"
    sha256 = hashlib.sha256(png_bytes).hexdigest()
    published_dir = runtime_dir / PUBLISHED_ASSETS_SUBDIR
    published_dir.mkdir(parents=True, exist_ok=True)
    target_path = published_dir / f"{asset_id}.png"
    temp_path = published_dir / f".{asset_id}.tmp"
    temp_path.write_bytes(png_bytes)
    os.replace(temp_path, target_path)

    return (
        {
            "assetId": asset_id,
            "mediaType": "image/png",
            "sha256": sha256,
            "storageRel": f"{PUBLISHED_ASSETS_SUBDIR}/{asset_id}.png",
        },
        target_path,
    )


def _build_public_snapshot(
    pack_id: str,
    version: int,
    source: dict[str, Any],
    content: dict[str, Any],
    asset_info: dict[str, Any] | None,
    published_audio_items: list[dict[str, Any]] | None = None,
) -> tuple[LessonPack, list[dict[str, Any]]]:
    """Project strictly public, reviewed educational data into an immutable LessonPack."""
    edition = str(source.get("edition") or "").strip()
    is_synthetic_fixture = edition == "simulated-fault-fixture"
    raw_page = source.get("sourcePage")
    source_page = int(raw_page) if isinstance(raw_page, int) and raw_page >= 1 else None
    printed_page = str(source.get("printedPage") or "").strip() or None
    figure_ref = str(source.get("figureRef") or "").strip() or None

    if is_synthetic_fixture:
        chapter = "सिमुलेटेड परीक्षण प्रकरण (NCERT PDF नहीं)"
        public_source = "Synthetic fault-demo fixture (human-reviewed for testing; not from NCERT PDF)."
    else:
        chapter = "कक्षा 10 विज्ञान · अध्याय 11: विद्युत"
        parts_desc = ["Teacher-supplied local PDF"]
        if source_page is not None:
            parts_desc.append(f"PDF page {source_page}")
        if printed_page:
            parts_desc.append(f"printed page {printed_page}")
        if figure_ref:
            parts_desc.append(f"Figure {figure_ref}")
        public_source = " · ".join(parts_desc)

    parts = content.get("parts") or []
    connections = content.get("connections") or []
    part_names_hi = {str(p["id"]): str(p["nameHi"]).strip() for p in parts}

    simple_loop = evaluate_simple_loop_eligibility(parts, connections)
    # Use authorised raster overlays whenever artwork is permitted so no wire routes are invented.
    if asset_info is not None:
        layout_mode = "authorised_raster"
    elif simple_loop["simulationEligible"]:
        layout_mode = "simple_series_loop"
    else:
        layout_mode = "accessible_list_only"

    traversal = _derive_published_traversal(
        parts,
        connections,
        is_simple_loop=(layout_mode == "simple_series_loop"),
    )

    public_parts = [
        {
            "id": str(p["id"]).strip(),
            "kind": str(p["kind"]).strip(),
            "nameHi": str(p["nameHi"]).strip(),
            "nameEn": str(p["nameEn"]).strip(),
            "explanationHi": str(p["inferredPurposeHi"]).strip(),
            "box": [float(c) for c in p["box"]],
            "priority": (
                int(p["priority"])
                if isinstance(p.get("priority"), (int, float))
                and not isinstance(p.get("priority"), bool)
                and 0 <= int(p["priority"]) <= 100
                else None
            ),
        }
        for p in parts
    ]
    public_links = []
    for conn in connections:
        raw_poly = conn.get("polyline")
        valid_poly = None
        if isinstance(raw_poly, list) and len(raw_poly) >= 2:
            cleaned_pts = []
            ok_poly = True
            for pt in raw_poly:
                if (
                    isinstance(pt, (list, tuple))
                    and len(pt) == 2
                    and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in pt)
                    and 0.0 <= float(pt[0]) <= 1.0
                    and 0.0 <= float(pt[1]) <= 1.0
                ):
                    cleaned_pts.append([float(pt[0]), float(pt[1])])
                else:
                    ok_poly = False
                    break
            if ok_poly:
                valid_poly = cleaned_pts
        public_links.append(
            {
                "id": str(conn["id"]).strip(),
                "fromId": str(conn["fromId"]).strip(),
                "toId": str(conn["toId"]).strip(),
                "labelHi": (
                    str(conn.get("descriptionHi") or "").strip()
                    or f"{part_names_hi.get(str(conn['fromId']), '')} से {part_names_hi.get(str(conn['toId']), '')} तक"
                ),
                "polyline": valid_poly,
                "pathApproved": bool(conn.get("pathApproved") and valid_poly is not None),
            }
        )

    ref_parts = [f"Chapter: {chapter}"]
    if source_page is not None:
        ref_parts.append(f"PDF page {source_page}")
    if printed_page:
        ref_parts.append(f"Printed page {printed_page}")
    if figure_ref:
        ref_parts.append(f"Figure {figure_ref}")
    evidence = [
        {
            "id": f"ev_v{version}_source",
            "claimHi": "यह पाठ मानव समीक्षक द्वारा स्रोत से मिलाकर स्वीकृत किया गया है।",
            "reference": " · ".join(ref_parts),
        }
    ]

    version_tag = f"{version}.0.0"
    public_assets: list[dict[str, Any]] = []
    manifest: list[dict[str, Any]] = []
    if asset_info is not None:
        asset_id = asset_info["assetId"]
        asset_path = f"/api/packs/{pack_id}/versions/{version}/assets/{asset_id}"
        alt_hi = (
            f"समीक्षित आरेख (चित्र {figure_ref})"
            if figure_ref
            else f"समीक्षित आरेख (PDF पृष्ठ {source_page or 1})"
        )
        public_assets.append(
            {
                "id": asset_id,
                "kind": "image",
                "path": asset_path,
                "altHi": alt_hi,
                "mediaType": asset_info["mediaType"],
                "byteLength": asset_info.get("byteLength"),
                "sha256": asset_info["sha256"],
                "version": version_tag,
            }
        )
        manifest.append(
            {
                "assetId": asset_id,
                "kind": "image",
                "mediaType": asset_info["mediaType"],
                "byteLength": asset_info.get("byteLength"),
                "sha256": asset_info["sha256"],
                "path": asset_path,
                "version": version_tag,
            }
        )

    available_hashes: dict[str, str] = {}
    audio_sources: list[str] = []
    for audio in published_audio_items or []:
        asset_id = audio["assetId"]
        asset_path = f"/api/packs/{pack_id}/versions/{version}/assets/{asset_id}"
        public_assets.append(
            {
                "id": f"audio_{audio['clipId']}",
                "kind": "audio",
                "path": asset_path,
                "altHi": f"समीक्षित हिन्दी ऑडियो ({audio['clipId']} · {audio['sourceType']})",
                "mediaType": audio["mediaType"],
                "byteLength": audio["byteLength"],
                "sha256": audio["sha256"],
                "version": version_tag,
                "clipId": audio["clipId"],
                "sourceType": audio["sourceType"],
                "textHash": audio["textHash"],
            }
        )
        manifest.append(
            {
                "assetId": asset_id,
                "clipId": audio["clipId"],
                "kind": "audio",
                "mediaType": audio["mediaType"],
                "byteLength": audio["byteLength"],
                "sha256": audio["sha256"],
                "path": asset_path,
                "version": version_tag,
                "sourceType": audio["sourceType"],
            }
        )
        available_hashes[audio["clipId"]] = audio["textHash"]
        audio_sources.append(audio["sourceType"])

    targets = extract_review_audio_targets(content, pack_version=version_tag)
    audio_coverage = (
        compute_audio_coverage(targets, available_hashes, audio_sources)
        if published_audio_items
        else None
    )

    title_hi = (
        f"समीक्षित विद्युत आरेख (चित्र {figure_ref})"
        if figure_ref
        else (
            "समीक्षित परीक्षण परिपथ"
            if is_synthetic_fixture
            else f"समीक्षित विद्युत आरेख (पृष्ठ {source_page or 1})"
        )
    )
    title_en = (
        f"Reviewed Vidyut Diagram (Figure {figure_ref})"
        if figure_ref
        else (
            "Reviewed Test Circuit"
            if is_synthetic_fixture
            else f"Reviewed Vidyut Diagram (Page {source_page or 1})"
        )
    )

    # Strictly validate the projected public pack — rejects any stray draft/review/path field.
    pack = LessonPack.model_validate(
        {
            "id": pack_id,
            "schemaVersion": "1.0",
            "version": version_tag,
            "titleHi": title_hi,
            "titleEn": title_en,
            "source": public_source,
            "provenance": "reviewed_pack",
            "overviewHi": str(content["overviewHi"]).strip(),
            "chapter": chapter,
            "sourcePage": source_page,
            "printedPage": printed_page,
            "figureRef": figure_ref,
            "reviewStatus": "human_reviewed",
            "isOriginalDemo": False,
            "diagram": {
                "id": f"diagram_{pack_id}_v{version}",
                "titleHi": title_hi,
                "altHi": f"{title_hi} — {len(public_parts)} समीक्षित भाग और {len(public_links)} सत्यापित जुड़ाव।",
                "layoutMode": layout_mode,
                "parts": public_parts,
                "links": public_links,
                "traversal": traversal,
            },
            "graph": content.get("graph"),
            "equation": content.get("equation"),
            "practice": content.get("practice"),
            "evidence": evidence,
            "assets": public_assets or None,
            "audioCoverage": audio_coverage,
        }
    )
    return pack, manifest


def _stage_published_audio_clip(
    clip_row: sqlite3.Row,
    runtime_dir: Path,
) -> tuple[dict[str, Any], Path]:
    allowed_root = (runtime_dir / AUDIO_STAGING_SUBDIR).resolve()
    src_path = (runtime_dir / str(clip_row["storage_rel"])).resolve()
    if allowed_root not in src_path.parents or not src_path.is_file():
        raise PublishBlockedError(
            f"Staged audio file missing for clip '{clip_row['clip_id']}'.",
            validation={"issues": [], "blockingCount": 1, "canPublish": False},
        )
    data = src_path.read_bytes()
    actual_sha = hashlib.sha256(data).hexdigest()
    if actual_sha != clip_row["sha256"]:
        raise PublishBlockedError(
            f"Integrity mismatch for staged audio clip '{clip_row['clip_id']}'.",
            validation={"issues": [], "blockingCount": 1, "canPublish": False},
        )
    ext = MIME_TO_EXT.get(str(clip_row["media_type"]), ".wav")
    asset_id = f"asset_{secrets.token_hex(8)}"
    published_dir = runtime_dir / PUBLISHED_ASSETS_SUBDIR
    published_dir.mkdir(parents=True, exist_ok=True)
    target_path = published_dir / f"{asset_id}{ext}"
    temp_path = published_dir / f".{asset_id}.tmp"
    temp_path.write_bytes(data)
    os.replace(temp_path, target_path)
    return (
        {
            "assetId": asset_id,
            "clipId": str(clip_row["clip_id"]),
            "mediaType": str(clip_row["media_type"]),
            "byteLength": len(data),
            "sha256": actual_sha,
            "storageRel": f"{PUBLISHED_ASSETS_SUBDIR}/{asset_id}{ext}",
            "sourceType": str(clip_row["source_type"]),
            "textHash": str(clip_row["text_hash"]),
        },
        target_path,
    )


def publish_review(
    draft_id: str,
    expected_revision: int,
    actor_role: str,
    checklist: dict[str, bool],
    note: str = "",
    allow_display_artwork: bool = False,
    runtime_dir: Path = RUNTIME_DIR,
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    """Atomically promote a draft to an immutable versioned reviewed pack."""
    if not is_stable_id(draft_id):
        raise ReviewNotFoundError("Invalid draft ID.")
    init_db(db_path)
    role = _normalize_role(actor_role)
    now = _utc_now_iso()

    required_keys = (
        "confirmedLabels",
        "confirmedRelationships",
        "confirmedWirePaths",
        "confirmedExplanations",
    )
    missing_checks = [key for key in required_keys if not checklist.get(key)]
    staged_files: list[Path] = []

    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        try:
            row = conn.execute(
                "SELECT * FROM review_drafts WHERE draft_id = ?",
                (draft_id,),
            ).fetchone()
            if row is None:
                raise ReviewNotFoundError(f"Review draft '{draft_id}' not found.")

            current_rev = int(row["revision"])
            if current_rev != expected_revision:
                raise RevisionConflictError(
                    f"Revision conflict: expected {expected_revision}, but server has revision {current_rev}.",
                    current_revision=current_rev,
                )

            source = json.loads(row["source_json"])
            content = json.loads(row["content_json"])
            validation = check_review_content(
                content, allowed_evidence_refs=source.get("allowedEvidenceRefs")
            )
            if not validation["canPublish"]:
                raise PublishBlockedError(
                    f"Cannot publish: {validation['blockingCount']} blocking issue(s) or unresolved item(s) remain.",
                    validation=validation,
                )
            if missing_checks:
                raise PublishBlockedError(
                    f"Human visual comparison checklist incomplete: missing {', '.join(missing_checks)}.",
                    validation=validation,
                )
            if content.get("practice") and not checklist.get("confirmedPractice"):
                raise PublishBlockedError(
                    "Practice publication requires explicit teacher sign-off on answers and wording (confirmedPractice).",
                    validation=validation,
                )

            # Reuse opaque pack ID for repeated publishes OR drafts cloned from an existing pack.
            linked_pack_id = source.get("linkedPackId")
            existing_pack = None
            if isinstance(linked_pack_id, str) and is_stable_id(linked_pack_id):
                existing_pack = conn.execute(
                    "SELECT pack_id, latest_version FROM published_packs WHERE pack_id = ?",
                    (linked_pack_id,),
                ).fetchone()
            if existing_pack is None:
                existing_pack = conn.execute(
                    "SELECT pack_id, latest_version FROM published_packs WHERE draft_id = ?",
                    (draft_id,),
                ).fetchone()

            if existing_pack is None:
                pack_id = f"pack_{secrets.token_hex(8)}"
                next_version = 1
            else:
                pack_id = existing_pack["pack_id"]
                max_row = conn.execute(
                    "SELECT COALESCE(MAX(version), 0) AS max_ver FROM published_versions WHERE pack_id = ?",
                    (pack_id,),
                ).fetchone()
                next_version = int(max_row["max_ver"]) + 1

            asset_info: dict[str, Any] | None = None
            if allow_display_artwork:
                staged = _stage_display_artwork(source, runtime_dir=runtime_dir)
                if staged is not None:
                    asset_info, art_path = staged
                    staged_files.append(art_path)

            # Include only approved, permitted, hash-matching staged audio clips.
            targets = extract_review_audio_targets(content, pack_version=f"{next_version}.0.0")
            target_hash_map = {t["clipId"]: t["textHash"] for t in targets}
            audio_rows = conn.execute(
                """
                SELECT * FROM audio_clips
                WHERE draft_id = ? AND review_status = 'approved' AND permitted = 1
                ORDER BY updated_at DESC, clip_record_id DESC
                """,
                (draft_id,),
            ).fetchall()
            published_audio: list[dict[str, Any]] = []
            seen_clip_ids: set[str] = set()
            for audio_row in audio_rows:
                cid = str(audio_row["clip_id"])
                if cid in seen_clip_ids:
                    continue
                if target_hash_map.get(cid) != audio_row["text_hash"]:
                    continue
                audio_meta, audio_path = _stage_published_audio_clip(audio_row, runtime_dir)
                staged_files.append(audio_path)
                published_audio.append(audio_meta)
                seen_clip_ids.add(cid)

            try:
                snapshot_pack, manifest = _build_public_snapshot(
                    pack_id=pack_id,
                    version=next_version,
                    source=source,
                    content=content,
                    asset_info=asset_info,
                    published_audio_items=published_audio,
                )
            except Exception as exc:
                raise PublishBlockedError(
                    f"Could not build valid public lesson pack: {exc}",
                    validation=validation,
                ) from exc

            pack_json = snapshot_pack.model_dump_json()
            manifest_json = json.dumps(manifest, ensure_ascii=False)

            if existing_pack is None:
                conn.execute(
                    """
                    INSERT INTO published_packs (pack_id, draft_id, latest_version, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (pack_id, draft_id, next_version, now, now),
                )
            else:
                conn.execute(
                    """
                    UPDATE published_packs
                    SET draft_id = ?, latest_version = ?, updated_at = ?
                    WHERE pack_id = ?
                    """,
                    (draft_id, next_version, now, pack_id),
                )

            conn.execute(
                """
                INSERT INTO published_versions (
                    pack_id, version, schema_version, created_at, pack_json, asset_manifest_json
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    pack_id,
                    next_version,
                    snapshot_pack.schemaVersion,
                    now,
                    pack_json,
                    manifest_json,
                ),
            )

            if asset_info is not None:
                conn.execute(
                    """
                    INSERT INTO published_assets (
                        pack_id, version, asset_id, media_type, sha256, storage_rel
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        pack_id,
                        next_version,
                        asset_info["assetId"],
                        asset_info["mediaType"],
                        asset_info["sha256"],
                        asset_info["storageRel"],
                    ),
                )
            for audio_meta in published_audio:
                conn.execute(
                    """
                    INSERT INTO published_assets (
                        pack_id, version, asset_id, media_type, sha256, storage_rel
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        pack_id,
                        next_version,
                        audio_meta["assetId"],
                        audio_meta["mediaType"],
                        audio_meta["sha256"],
                        audio_meta["storageRel"],
                    ),
                )

            next_rev = current_rev + 1
            approval = {
                "actorRole": role,
                "timestamp": now,
                "approvedRevision": next_rev,
                "publishedPackId": pack_id,
                "publishedVersion": next_version,
                "checklist": {key: True for key in required_keys},
                "allowDisplayArtwork": bool(asset_info is not None),
                "publishedAudioClips": len(published_audio),
                "note": note.strip(),
                "ruleNote": "A rule pass cannot establish visual truth; approved by human comparison.",
            }
            approval_json = json.dumps(approval, ensure_ascii=False)
            conn.execute(
                """
                UPDATE review_drafts
                SET provenance = 'reviewed_pack',
                    status = 'published',
                    revision = ?,
                    approval_json = ?,
                    audio_valid = 1,
                    questions_valid = 1,
                    updated_at = ?
                WHERE draft_id = ?
                """,
                (next_rev, approval_json, now, draft_id),
            )
            conn.execute(
                """
                INSERT INTO review_history (
                    draft_id, revision, action, actor_role, timestamp,
                    before_json, after_json, summary
                ) VALUES (?, ?, 'published', ?, ?, ?, ?, ?)
                """,
                (
                    draft_id,
                    next_rev,
                    role,
                    now,
                    row["content_json"],
                    row["content_json"],
                    note.strip()
                    or f"Published immutable reviewed pack {pack_id} v{next_version} ({len(published_audio)} audio clip(s)).",
                ),
            )
            updated = conn.execute(
                "SELECT * FROM review_drafts WHERE draft_id = ?",
                (draft_id,),
            ).fetchone()
            detail = _row_to_detail(conn, updated)
            conn.commit()
            return detail
        except Exception:
            conn.rollback()
            for staged_path in staged_files:
                staged_path.unlink(missing_ok=True)
            raise


def revert_published_pack_latest(
    pack_id: str,
    target_version: int,
    actor_role: str = "teacher_reviewer",
    note: str = "",
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    """Repoint latest_version to a previously approved immutable version without rewriting it."""
    if not is_stable_id(pack_id) or target_version < 1:
        raise PackNotFoundError("Invalid pack ID or target version.")
    if not db_path.exists():
        raise PackNotFoundError(f"Published pack '{pack_id}' not found.")
    role = _normalize_role(actor_role)
    now = _utc_now_iso()

    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        try:
            pack_row = conn.execute(
                "SELECT pack_id, draft_id, latest_version, created_at FROM published_packs WHERE pack_id = ?",
                (pack_id,),
            ).fetchone()
            if pack_row is None:
                raise PackNotFoundError(f"Published pack '{pack_id}' not found.")

            target_row = conn.execute(
                "SELECT version FROM published_versions WHERE pack_id = ? AND version = ?",
                (pack_id, target_version),
            ).fetchone()
            if target_row is None:
                raise PackNotFoundError(
                    f"Version {target_version} does not exist for pack '{pack_id}'."
                )

            previous_latest = int(pack_row["latest_version"])
            conn.execute(
                "UPDATE published_packs SET latest_version = ?, updated_at = ? WHERE pack_id = ?",
                (target_version, now, pack_id),
            )
            draft_row = conn.execute(
                "SELECT revision, content_json FROM review_drafts WHERE draft_id = ?",
                (pack_row["draft_id"],),
            ).fetchone()
            if draft_row is not None:
                summary = (
                    note.strip()
                    or f"Reverted latest pointer for {pack_id} from v{previous_latest} to v{target_version} (versions unchanged)."
                )
                conn.execute(
                    """
                    INSERT INTO review_history (
                        draft_id, revision, action, actor_role, timestamp,
                        before_json, after_json, summary
                    ) VALUES (?, ?, 'reverted_latest', ?, ?, ?, ?, ?)
                    """,
                    (
                        pack_row["draft_id"],
                        int(draft_row["revision"]),
                        role,
                        now,
                        draft_row["content_json"],
                        draft_row["content_json"],
                        summary,
                    ),
                )
            versions = _read_version_list(conn, pack_id, target_version)
            conn.commit()
            return {
                "packId": pack_id,
                "latestVersion": target_version,
                "previousLatestVersion": previous_latest,
                "createdAt": pack_row["created_at"],
                "updatedAt": now,
                "versions": versions,
            }
        except Exception:
            conn.rollback()
            raise


def list_published_pack_summaries(db_path: Path = DB_PATH) -> list[PackSummary]:
    """Return strictly public summaries of each published pack at its latest pointer."""
    if not db_path.exists():
        return []
    with closing(_connect(db_path)) as conn:
        table_exists = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'published_packs'"
        ).fetchone()
        if table_exists is None:
            return []
        rows = conn.execute(
            """
            SELECT p.pack_id, p.latest_version, v.pack_json
            FROM published_packs p
            JOIN published_versions v
              ON v.pack_id = p.pack_id AND v.version = p.latest_version
            ORDER BY p.updated_at DESC, p.pack_id ASC
            """
        ).fetchall()
    summaries: list[PackSummary] = []
    for row in rows:
        pack = LessonPack.model_validate(json.loads(row["pack_json"]))
        summaries.append(
            PackSummary(
                id=pack.id,
                schemaVersion=pack.schemaVersion,
                version=pack.version,
                titleHi=pack.titleHi,
                titleEn=pack.titleEn,
                source=pack.source,
                provenance=pack.provenance,
                overviewHi=pack.overviewHi,
                partCount=len(pack.diagram.parts),
                latestVersion=int(row["latest_version"]),
                isOriginalDemo=False,
                chapter=pack.chapter,
                sourcePage=pack.sourcePage,
                printedPage=pack.printedPage,
                figureRef=pack.figureRef,
                reviewStatus=pack.reviewStatus,
            )
        )
    return summaries


def get_published_pack(
    pack_id: str,
    version: int | None = None,
    db_path: Path = DB_PATH,
) -> LessonPack:
    """Return an immutable published LessonPack (latest pointer when version is omitted)."""
    if not is_stable_id(pack_id) or (version is not None and version < 1):
        raise PackNotFoundError(f"Lesson pack '{pack_id}' not found.")
    if not db_path.exists():
        raise PackNotFoundError(f"Lesson pack '{pack_id}' not found.")
    with closing(_connect(db_path)) as conn:
        table_exists = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'published_packs'"
        ).fetchone()
        if table_exists is None:
            raise PackNotFoundError(f"Lesson pack '{pack_id}' not found.")
        if version is None:
            row = conn.execute(
                """
                SELECT v.pack_json
                FROM published_packs p
                JOIN published_versions v
                  ON v.pack_id = p.pack_id AND v.version = p.latest_version
                WHERE p.pack_id = ?
                """,
                (pack_id,),
            ).fetchone()
        else:
            row = conn.execute(
                "SELECT pack_json FROM published_versions WHERE pack_id = ? AND version = ?",
                (pack_id, version),
            ).fetchone()
    if row is None:
        raise PackNotFoundError(f"Lesson pack '{pack_id}' not found.")
    return LessonPack.model_validate(json.loads(row["pack_json"]))


def list_published_pack_versions(
    pack_id: str, db_path: Path = DB_PATH
) -> list[dict[str, Any]]:
    if not is_stable_id(pack_id) or not db_path.exists():
        raise PackNotFoundError(f"Lesson pack '{pack_id}' not found.")
    with closing(_connect(db_path)) as conn:
        table_exists = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'published_packs'"
        ).fetchone()
        if table_exists is None:
            raise PackNotFoundError(f"Lesson pack '{pack_id}' not found.")
        pack_row = conn.execute(
            "SELECT latest_version FROM published_packs WHERE pack_id = ?",
            (pack_id,),
        ).fetchone()
        if pack_row is None:
            raise PackNotFoundError(f"Lesson pack '{pack_id}' not found.")
        return _read_version_list(conn, pack_id, int(pack_row["latest_version"]))


def get_published_asset_bytes(
    pack_id: str,
    version: int,
    asset_id: str,
    runtime_dir: Path = RUNTIME_DIR,
    db_path: Path = DB_PATH,
) -> tuple[bytes, str]:
    """Serve only an allowlisted asset bound to an exact published (pack_id, version, asset_id)."""
    if not is_stable_id(pack_id) or not is_stable_id(asset_id) or version < 1:
        raise PackNotFoundError("Asset not found.")
    if not db_path.exists():
        raise PackNotFoundError("Asset not found.")
    with closing(_connect(db_path)) as conn:
        row = conn.execute(
            """
            SELECT media_type, sha256, storage_rel
            FROM published_assets
            WHERE pack_id = ? AND version = ? AND asset_id = ?
            """,
            (pack_id, version, asset_id),
        ).fetchone()
    if row is None:
        raise PackNotFoundError("Asset not found.")

    allowed_root = (runtime_dir / PUBLISHED_ASSETS_SUBDIR).resolve()
    candidate = (runtime_dir / row["storage_rel"]).resolve()
    # Defense against path traversal even if SQLite storage_rel were tampered with.
    if allowed_root not in candidate.parents or not candidate.is_file():
        raise PackNotFoundError("Asset not found.")

    data = candidate.read_bytes()
    if hashlib.sha256(data).hexdigest() != row["sha256"]:
        raise PackNotFoundError("Asset integrity check failed.")
    return data, str(row["media_type"])


def build_draft_cache_key(
    image_digest: str,
    normalized_context: str,
    edition: str,
    source_page: int,
    crop_box: list[float],
    language: str,
    model_tag: str,
    model_digest: str | None,
    prompt_version: str,
    schema_version: str,
) -> str:
    """Derive a collision-safe SHA-256 key across every generation input and version."""
    canonical = {
        "imageDigest": image_digest.strip(),
        "normalizedContext": normalize_context_text(normalized_context),
        "edition": edition.strip(),
        "sourcePage": int(source_page),
        "cropBox": [round(float(v), 4) for v in crop_box],
        "language": language.strip().lower(),
        "modelTag": model_tag.strip(),
        "modelDigest": model_digest.strip() if isinstance(model_digest, str) and model_digest.strip() else "tag_only",
        "promptVersion": prompt_version.strip(),
        "schemaVersion": schema_version.strip(),
    }
    encoded = json.dumps(canonical, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _unlink_private_cache_rel(runtime_dir: Path, rel_path: str | None) -> None:
    if not rel_path:
        return
    allowed_root = (runtime_dir / PRIVATE_CACHE_SUBDIR).resolve()
    candidate = (runtime_dir / rel_path).resolve()
    if allowed_root in candidate.parents:
        candidate.unlink(missing_ok=True)


def get_cached_draft(
    cache_key: str,
    runtime_dir: Path = RUNTIME_DIR,
    db_path: Path = DB_PATH,
) -> dict[str, Any] | None:
    """Look up an unmodified cached draft by composite key without touching teacher edits."""
    init_db(db_path)
    now = datetime.now(timezone.utc).isoformat(timespec="microseconds")
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        try:
            row = conn.execute(
                "SELECT record_json, generated_at FROM draft_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
            if row is None:
                conn.commit()
                return None
            conn.execute(
                "UPDATE draft_cache SET last_accessed_at = ? WHERE cache_key = ?",
                (now, cache_key),
            )
            count = int(conn.execute("SELECT COUNT(*) FROM draft_cache").fetchone()[0])
            conn.commit()
        except Exception:
            conn.rollback()
            raise

    record = json.loads(row["record_json"])
    record["generatedAt"] = row["generated_at"]
    record["cacheHit"] = True
    record["cacheBypassed"] = False
    record["provenance"] = "previously_generated_draft"
    record["status"] = "unsupported" if record.get("status") == "unsupported" else "cached"
    record["cacheEntryCount"] = count
    return record


def put_cached_draft(
    cache_key: str,
    record: dict[str, Any],
    crop_png_bytes: bytes,
    normalized_context: str,
    runtime_dir: Path = RUNTIME_DIR,
    db_path: Path = DB_PATH,
    max_entries: int = MAX_DRAFT_CACHE_ENTRIES,
    max_total_bytes: int = MAX_DRAFT_CACHE_TOTAL_BYTES,
) -> int:
    """Persist an AI draft separately from teacher edits and evict oldest rows past caps."""
    init_db(db_path)
    now = datetime.now(timezone.utc).isoformat(timespec="microseconds")
    cache_dir = runtime_dir / PRIVATE_CACHE_SUBDIR
    cache_dir.mkdir(parents=True, exist_ok=True)
    rel_path = f"{PRIVATE_CACHE_SUBDIR}/{cache_key[:24]}.png"
    target_path = cache_dir / f"{cache_key[:24]}.png"
    temp_path = cache_dir / f".{cache_key[:24]}.tmp"
    temp_path.write_bytes(crop_png_bytes)
    os.replace(temp_path, target_path)

    stored_record = {**record, "cacheKey": cache_key, "cacheHit": False}
    record_json = json.dumps(stored_record, ensure_ascii=False)
    size_bytes = len(record_json.encode("utf-8")) + len(crop_png_bytes)
    evicted_rels: list[str | None] = []

    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        try:
            conn.execute(
                """
                INSERT OR REPLACE INTO draft_cache (
                    cache_key, source_doc_id, source_page, edition, crop_box_json,
                    image_digest, normalized_context, language, model_tag, model_digest,
                    model_digest_source, prompt_version, schema_version, generated_at,
                    last_accessed_at, record_json, derived_asset_rel, size_bytes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    cache_key,
                    str(record["sourceDocId"]),
                    int(record["sourcePage"]),
                    str(record["edition"]),
                    json.dumps(record.get("cropBox", [])),
                    str(record["cropHashSha256"]),
                    normalized_context,
                    str(record.get("language", "hi")),
                    str(record["modelTag"]),
                    record.get("modelDigest"),
                    str(record.get("modelDigestSource", "tag_only")),
                    str(record.get("promptVersion", "")),
                    str(record.get("schemaVersion", "")),
                    str(record["generatedAt"]),
                    now,
                    record_json,
                    rel_path,
                    size_bytes,
                ),
            )

            # Evict least-recently-used rows until both entry count and byte budget fit caps.
            rows = conn.execute(
                """
                SELECT cache_key, derived_asset_rel, size_bytes
                FROM draft_cache
                ORDER BY last_accessed_at DESC, rowid DESC
                """
            ).fetchall()
            kept_bytes = 0
            for index, row in enumerate(rows):
                entry_size = int(row["size_bytes"])
                if index >= max_entries or (index > 0 and kept_bytes + entry_size > max_total_bytes):
                    conn.execute("DELETE FROM draft_cache WHERE cache_key = ?", (row["cache_key"],))
                    if row["derived_asset_rel"] != rel_path:
                        evicted_rels.append(row["derived_asset_rel"])
                else:
                    kept_bytes += entry_size

            entry_count = int(conn.execute("SELECT COUNT(*) FROM draft_cache").fetchone()[0])
            conn.commit()
        except Exception:
            conn.rollback()
            _unlink_private_cache_rel(runtime_dir, rel_path)
            raise

    for stale_rel in evicted_rels:
        _unlink_private_cache_rel(runtime_dir, stale_rel)
    return entry_count


def delete_cached_drafts_for_document(
    source_doc_id: str,
    runtime_dir: Path = RUNTIME_DIR,
    db_path: Path = DB_PATH,
) -> dict[str, int]:
    """Delete cached drafts, derived cache PNGs, and unpublished raw crops for a deleted PDF."""
    if not db_path.exists():
        return {"removedCachedDrafts": 0, "scrubbedUnpublishedCrops": 0}
    init_db(db_path)
    rels_to_unlink: list[str | None] = []
    scrubbed_count = 0

    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        try:
            cache_rows = conn.execute(
                "SELECT derived_asset_rel FROM draft_cache WHERE source_doc_id = ?",
                (source_doc_id,),
            ).fetchall()
            rels_to_unlink = [r["derived_asset_rel"] for r in cache_rows]
            conn.execute("DELETE FROM draft_cache WHERE source_doc_id = ?", (source_doc_id,))

            # Keep teacher text/history auditable, while stripping private raw crops from drafts not yet published.
            review_rows = conn.execute(
                "SELECT draft_id, status, source_json FROM review_drafts"
            ).fetchall()
            for r in review_rows:
                if r["status"] == "published":
                    continue
                source = json.loads(r["source_json"])
                if source.get("sourceDocId") == source_doc_id and "cropImageBase64" in source:
                    source.pop("cropImageBase64", None)
                    source["sourceDeleted"] = True
                    conn.execute(
                        "UPDATE review_drafts SET source_json = ? WHERE draft_id = ?",
                        (json.dumps(source, ensure_ascii=False), r["draft_id"]),
                    )
                    scrubbed_count += 1
            conn.commit()
        except Exception:
            conn.rollback()
            raise

    for rel in rels_to_unlink:
        _unlink_private_cache_rel(runtime_dir, rel)
    return {
        "removedCachedDrafts": len(rels_to_unlink),
        "scrubbedUnpublishedCrops": scrubbed_count,
    }


def prune_orphaned_draft_cache(
    runtime_dir: Path = RUNTIME_DIR,
    db_path: Path = DB_PATH,
) -> int:
    """Remove cached drafts whose temporary source PDF has already expired or been deleted."""
    if not db_path.exists():
        return 0
    with closing(_connect(db_path)) as conn:
        table_exists = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'draft_cache'"
        ).fetchone()
        if table_exists is None:
            return 0
        doc_ids = [
            str(row["source_doc_id"])
            for row in conn.execute("SELECT DISTINCT source_doc_id FROM draft_cache").fetchall()
        ]
    removed = 0
    for doc_id in doc_ids:
        if not (runtime_dir / f"{doc_id}.pdf").exists():
            result = delete_cached_drafts_for_document(doc_id, runtime_dir=runtime_dir, db_path=db_path)
            removed += result["removedCachedDrafts"]
    return removed


def seed_fault_demo_draft(db_path: Path = DB_PATH) -> dict[str, Any]:
    """Seed a synthetic fault-demonstration draft with one deliberate incorrect link."""
    source_meta = {
        "sourceDocId": "synthetic_fault_fixture",
        "sourcePage": 1,
        "printedPage": "N/A (synthetic test fixture)",
        "figureRef": "FAULT-DEMO-1",
        "edition": "simulated-fault-fixture",
        "modelTag": "none (hand-authored test fixture)",
        "cropHashSha256": "synthetic-no-pdf-crop",
        "allowedEvidenceRefs": ["fixture:fault_demo"],
    }
    content = {
        "diagramStatus": "circuit_detected",
        "overviewHi": "यह एक सिमुलेटेड दोष परीक्षण ड्राफ्ट है। इसमें तार 2 जानबूझकर गलत जोड़ा गया है ताकि समीक्षक उसे सुधार सके।",
        "parts": [
            {
                "id": "cell_1",
                "nameHi": "विद्युत सेल",
                "nameEn": "Electric cell",
                "kind": "cell",
                "observedAppearance": "Top-left cell symbol placeholder.",
                "inferredPurposeHi": "परिपथ में विभवांतर बनाता है।",
                "box": [0.08, 0.14, 0.3, 0.2],
                "evidenceRefs": ["fixture:fault_demo"],
            },
            {
                "id": "key_1",
                "nameHi": "बंद कुंजी",
                "nameEn": "Closed key",
                "kind": "switch",
                "observedAppearance": "Top-right closed key placeholder.",
                "inferredPurposeHi": "बंद रहने पर परिपथ पूरा करती है।",
                "box": [0.62, 0.14, 0.3, 0.2],
                "evidenceRefs": ["fixture:fault_demo"],
            },
            {
                "id": "bulb_1",
                "nameHi": "विद्युत बल्ब",
                "nameEn": "Electric bulb",
                "kind": "bulb",
                "observedAppearance": "Bottom-right bulb placeholder.",
                "inferredPurposeHi": "विद्युत ऊर्जा को प्रकाश में बदलता है।",
                "box": [0.62, 0.64, 0.3, 0.2],
                "evidenceRefs": ["fixture:fault_demo"],
            },
            {
                "id": "ammeter_1",
                "nameHi": "एमीटर",
                "nameEn": "Ammeter",
                "kind": "ammeter",
                "observedAppearance": "Bottom-left ammeter placeholder.",
                "inferredPurposeHi": "एमीटर विद्युत धारा मापता है।",
                "box": [0.08, 0.64, 0.3, 0.2],
                "evidenceRefs": ["fixture:fault_demo"],
            },
        ],
        "connections": [
            {
                "id": "wire_1",
                "fromId": "cell_1",
                "toId": "key_1",
                "descriptionHi": "तार 1: सेल से बंद कुंजी तक",
                "certainty": "observed",
                "evidenceRefs": ["fixture:fault_demo"],
            },
            {
                "id": "wire_2",
                "fromId": "key_1",
                "toId": "ammeter_1",
                "descriptionHi": "गलत तार 2: बंद कुंजी से सीधे एमीटर तक (बल्ब छूट गया)",
                "certainty": "uncertain",
                "evidenceRefs": ["fixture:fault_demo"],
            },
            {
                "id": "wire_3",
                "fromId": "bulb_1",
                "toId": "ammeter_1",
                "descriptionHi": "तार 3: बल्ब से एमीटर तक",
                "certainty": "observed",
                "evidenceRefs": ["fixture:fault_demo"],
            },
            {
                "id": "wire_4",
                "fromId": "ammeter_1",
                "toId": "cell_1",
                "descriptionHi": "तार 4: एमीटर से सेल तक",
                "certainty": "observed",
                "evidenceRefs": ["fixture:fault_demo"],
            },
        ],
        "unresolvedItems": [
            "Fault fixture: verify wire_2 endpoint (currently bypasses bulb_1 to ammeter_1)."
        ],
    }
    return create_review_draft(
        draft_id=FAULT_DEMO_ID,
        provenance="simulated_test_data",
        source_meta=source_meta,
        content=content,
        actor_role="content_author",
        summary="Seeded synthetic fault-demo fixture with deliberate incorrect link (wire_2).",
        db_path=db_path,
    )


def _audio_clip_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "clipRecordId": row["clip_record_id"],
        "draftId": row["draft_id"],
        "clipId": row["clip_id"],
        "section": row["section"],
        "essential": bool(row["essential"]),
        "textHash": row["text_hash"],
        "dedupKey": row["dedup_key"],
        "textPreview": row["text_preview"],
        "sourceType": row["source_type"],
        "provider": row["provider"],
        "model": row["model"],
        "speaker": row["speaker"],
        "language": row["language"],
        "mediaType": row["media_type"],
        "byteLength": int(row["byte_length"]),
        "sha256": row["sha256"],
        "reviewStatus": row["review_status"],
        "permitted": bool(row["permitted"]),
        "technicalTerms": json.loads(row["technical_terms_json"]),
        "paidChars": int(row["paid_chars"]),
        "providerRequestId": row["provider_request_id"],
        "actorRole": row["actor_role"],
        "note": row["note"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def stage_audio_clip(
    draft_id: str,
    clip_id: str,
    section: str,
    essential: bool,
    spoken_text: str,
    dedup_key: str,
    audio_bytes: bytes,
    mime_type: str,
    source_type: str,
    provider: str = "none",
    model: str | None = None,
    speaker: str | None = None,
    language: str = SUPPORTED_HINDI_LANGUAGE,
    paid_chars: int = 0,
    provider_request_id: str | None = None,
    actor_role: str = "content_author",
    note: str = "",
    runtime_dir: Path = RUNTIME_DIR,
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    """Validate and save a human or synthesized audio clip in private staging as pending_review."""
    if not is_stable_id(draft_id) or not is_stable_id(clip_id):
        raise ValueError("draft_id and clip_id must be language-independent ASCII IDs.")
    norm_mime, ext = validate_audio_bytes(audio_bytes, mime_type)
    init_db(db_path)
    role = _normalize_role(actor_role)
    now = _utc_now_iso()
    clip_record_id = f"stg_{secrets.token_hex(8)}"
    sha256 = hashlib.sha256(audio_bytes).hexdigest()
    text_hash = hash_spoken_text(spoken_text)
    terms = detect_technical_words_and_units(spoken_text)

    staging_dir = runtime_dir / AUDIO_STAGING_SUBDIR
    staging_dir.mkdir(parents=True, exist_ok=True)
    storage_rel = f"{AUDIO_STAGING_SUBDIR}/{clip_record_id}{ext}"
    target_path = staging_dir / f"{clip_record_id}{ext}"
    temp_path = staging_dir / f".{clip_record_id}.tmp"
    temp_path.write_bytes(audio_bytes)
    os.replace(temp_path, target_path)

    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        try:
            draft_exists = conn.execute(
                "SELECT 1 FROM review_drafts WHERE draft_id = ?", (draft_id,)
            ).fetchone()
            if draft_exists is None:
                raise ReviewNotFoundError(f"Review draft '{draft_id}' not found.")

            conn.execute(
                """
                INSERT INTO audio_clips (
                    clip_record_id, draft_id, clip_id, section, essential,
                    text_hash, dedup_key, text_preview, source_type, provider,
                    model, speaker, language, media_type, byte_length, sha256,
                    storage_rel, review_status, permitted, technical_terms_json,
                    paid_chars, provider_request_id, actor_role, note, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', 0, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    clip_record_id,
                    draft_id,
                    clip_id,
                    section,
                    1 if essential else 0,
                    text_hash,
                    dedup_key,
                    spoken_text[:400],
                    source_type,
                    provider,
                    model,
                    speaker,
                    language,
                    norm_mime,
                    len(audio_bytes),
                    sha256,
                    storage_rel,
                    json.dumps(terms, ensure_ascii=False),
                    int(paid_chars),
                    provider_request_id,
                    role,
                    note.strip(),
                    now,
                    now,
                ),
            )
            row = conn.execute(
                "SELECT * FROM audio_clips WHERE clip_record_id = ?",
                (clip_record_id,),
            ).fetchone()
            conn.commit()
            return _audio_clip_row_to_dict(row)
        except Exception:
            conn.rollback()
            target_path.unlink(missing_ok=True)
            raise


def list_audio_clips_for_draft(draft_id: str, db_path: Path = DB_PATH) -> list[dict[str, Any]]:
    if not is_stable_id(draft_id):
        raise ReviewNotFoundError("Invalid draft ID.")
    init_db(db_path)
    with closing(_connect(db_path)) as conn:
        rows = conn.execute(
            """
            SELECT * FROM audio_clips
            WHERE draft_id = ?
            ORDER BY updated_at DESC, clip_record_id DESC
            """,
            (draft_id,),
        ).fetchall()
    return [_audio_clip_row_to_dict(row) for row in rows]


def find_audio_clip_by_dedup_key(dedup_key: str, db_path: Path = DB_PATH) -> dict[str, Any] | None:
    if not dedup_key:
        return None
    init_db(db_path)
    with closing(_connect(db_path)) as conn:
        row = conn.execute(
            """
            SELECT * FROM audio_clips
            WHERE dedup_key = ? AND review_status != 'invalidated' AND review_status != 'rejected'
            ORDER BY updated_at DESC
            LIMIT 1
            """,
            (dedup_key,),
        ).fetchone()
    return _audio_clip_row_to_dict(row) if row is not None else None


def get_existing_audio_dedup_keys(draft_id: str | None = None, db_path: Path = DB_PATH) -> set[str]:
    init_db(db_path)
    with closing(_connect(db_path)) as conn:
        if draft_id:
            rows = conn.execute(
                """
                SELECT dedup_key FROM audio_clips
                WHERE draft_id = ? AND review_status NOT IN ('invalidated', 'rejected')
                """,
                (draft_id,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT dedup_key FROM audio_clips WHERE review_status NOT IN ('invalidated', 'rejected')"
            ).fetchall()
    return {str(r["dedup_key"]) for r in rows}


def review_staged_audio_clip(
    clip_record_id: str,
    decision: str,
    permitted: bool,
    actor_role: str = "teacher_reviewer",
    note: str = "",
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    """Approve or reject a staged audio clip after human pronunciation and unit QA."""
    if decision not in ("approved", "rejected"):
        raise ValueError("Decision must be 'approved' or 'rejected'.")
    init_db(db_path)
    role = _normalize_role(actor_role)
    now = _utc_now_iso()
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        try:
            row = conn.execute(
                "SELECT * FROM audio_clips WHERE clip_record_id = ?",
                (clip_record_id,),
            ).fetchone()
            if row is None:
                raise PackNotFoundError(f"Staged audio clip '{clip_record_id}' not found.")
            if row["review_status"] == "invalidated" and decision == "approved":
                raise PublishBlockedError(
                    "Cannot approve an invalidated clip whose text changed. Re-record or re-synthesize first.",
                    validation={"issues": [], "blockingCount": 1, "canPublish": False},
                )
            safe_permitted = 1 if (decision == "approved" and permitted) else 0
            conn.execute(
                """
                UPDATE audio_clips
                SET review_status = ?, permitted = ?, actor_role = ?, note = ?, updated_at = ?
                WHERE clip_record_id = ?
                """,
                (decision, safe_permitted, role, note.strip(), now, clip_record_id),
            )
            updated = conn.execute(
                "SELECT * FROM audio_clips WHERE clip_record_id = ?",
                (clip_record_id,),
            ).fetchone()
            conn.commit()
            return _audio_clip_row_to_dict(updated)
        except Exception:
            conn.rollback()
            raise


def get_staged_audio_bytes(
    clip_record_id: str,
    runtime_dir: Path = RUNTIME_DIR,
    db_path: Path = DB_PATH,
) -> tuple[bytes, str]:
    init_db(db_path)
    with closing(_connect(db_path)) as conn:
        row = conn.execute(
            "SELECT media_type, sha256, storage_rel FROM audio_clips WHERE clip_record_id = ?",
            (clip_record_id,),
        ).fetchone()
    if row is None:
        raise PackNotFoundError("Staged audio clip not found.")
    allowed_root = (runtime_dir / AUDIO_STAGING_SUBDIR).resolve()
    candidate = (runtime_dir / str(row["storage_rel"])).resolve()
    if allowed_root not in candidate.parents or not candidate.is_file():
        raise PackNotFoundError("Staged audio file missing.")
    data = candidate.read_bytes()
    if hashlib.sha256(data).hexdigest() != row["sha256"]:
        raise PackNotFoundError("Staged audio integrity check failed.")
    return data, str(row["media_type"])


def clone_published_pack_to_draft(
    pack_id: str,
    source_version: int | None = None,
    actor_role: str = "teacher_reviewer",
    runtime_dir: Path = RUNTIME_DIR,
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    """Clone an immutable published version into a fresh draft so audio can be added without mutating vN."""
    pack = get_published_pack(pack_id, version=source_version, db_path=db_path)
    actual_ver = source_version
    if actual_ver is None:
        versions = list_published_pack_versions(pack_id, db_path=db_path)
        latest = next((v for v in versions if v["isLatest"]), versions[0])
        actual_ver = int(latest["version"])

    clone_id = f"clone_{secrets.token_hex(6)}"
    source_meta: dict[str, Any] = {
        "sourceDocId": f"cloned_{pack_id}_v{actual_ver}",
        "sourcePage": pack.sourcePage or 1,
        "printedPage": pack.printedPage or "",
        "figureRef": pack.figureRef or "",
        "edition": f"cloned-from-v{actual_ver}",
        "linkedPackId": pack_id,
        "clonedFromVersion": actual_ver,
        "allowedEvidenceRefs": [f"clone:{pack_id}:v{actual_ver}"],
    }

    # Carry forward previously permitted display artwork only (never raw unapproved images).
    img_asset = next((a for a in (pack.assets or []) if a.kind == "image"), None)
    if img_asset is not None:
        try:
            img_bytes, _mime = get_published_asset_bytes(
                pack_id, actual_ver, img_asset.id, runtime_dir=runtime_dir, db_path=db_path
            )
            source_meta["cropImageBase64"] = base64.b64encode(img_bytes).decode("ascii")
        except PackNotFoundError:
            pass

    content = {
        "diagramStatus": "circuit_detected",
        "overviewHi": pack.overviewHi,
        "parts": [
            {
                "id": p.id,
                "nameHi": p.nameHi,
                "nameEn": p.nameEn,
                "kind": p.kind,
                "observedAppearance": f"Cloned from reviewed {pack_id} v{actual_ver}.",
                "inferredPurposeHi": p.explanationHi,
                "box": list(p.box),
                **({"priority": p.priority} if p.priority is not None else {}),
                "evidenceRefs": [f"clone:{pack_id}:v{actual_ver}"],
            }
            for p in pack.diagram.parts
        ],
        "connections": [
            {
                "id": link.id,
                "fromId": link.fromId,
                "toId": link.toId,
                "descriptionHi": link.labelHi,
                **({"polyline": [list(pt) for pt in link.polyline]} if link.polyline else {}),
                **({"pathApproved": True} if link.pathApproved else {}),
                "certainty": "observed",
                "evidenceRefs": [f"clone:{pack_id}:v{actual_ver}"],
            }
            for link in pack.diagram.links
        ],
        "unresolvedItems": [],
        **({"graph": pack.graph.model_dump()} if pack.graph is not None else {}),
        **({"equation": pack.equation.model_dump()} if pack.equation is not None else {}),
        **({"practice": [item.model_dump() for item in pack.practice]} if pack.practice is not None else {}),
    }
    return create_review_draft(
        draft_id=clone_id,
        provenance="previously_generated_draft",
        source_meta=source_meta,
        content=content,
        actor_role=actor_role,
        summary=f"Cloned immutable pack {pack_id} v{actual_ver} into new draft for audio/review updates.",
        db_path=db_path,
    )


# ---------------------------------------------------------------------------
# Chapter Index, Resumable Sequential Queue, and Honest Coverage Ledger
# (reuses the single SQLite DB and published_packs/published_versions tables)
# ---------------------------------------------------------------------------

ALLOWED_REGION_KINDS = frozenset({"circuit", "graph", "equation", "summary", "practice"})
PARTIAL_SCOPE_HI = "अध्याय 11 से चयनित गतिविधियाँ"
PARTIAL_SCOPE_EN = "Selected activities from Chapter 11"
COMPLETE_SCOPE_HI = "अध्याय 11 — पूर्ण जाँची गई सूची"
COMPLETE_SCOPE_EN = "Chapter 11 — complete checked inventory"


def _compute_region_content_hash(
    page_number: int,
    kind: str,
    box: list[float],
    extracted_hint: str,
) -> str:
    canonical = json.dumps(
        {
            "page": int(page_number),
            "kind": kind,
            "box": [round(float(v), 4) for v in box],
            "hint": (extracted_hint or "").strip(),
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    return hashlib.sha256(canonical).hexdigest()


def discover_chapter_candidates(text: str, page_number: int) -> list[dict[str, Any]]:
    """Heuristic discovery of candidate circuits, graphs, and equations from extracted page text."""
    lines = [line.strip() for line in (text or "").splitlines() if line.strip()]
    candidates: list[dict[str, Any]] = []
    seen_kinds: set[str] = set()

    for idx, line in enumerate(lines):
        low = line.lower()
        kind: str | None = None
        if any(tok in line for tok in ("एमीटर", "बल्ब", "कुंजी", "विद्युत सेल", "परिपथ")) or any(
            tok in low for tok in ("ammeter", "bulb", "circuit", "switch")
        ):
            kind = "circuit"
        elif any(tok in line for tok in ("ग्राफ", "आरेख", "सारणी", "तालिका")) or any(
            tok in low for tok in ("v-i", "v–i", "graph", "table")
        ):
            kind = "graph"
        elif any(tok in line for tok in ("सूत्र", "समीकरण", "Ω")) or any(
            tok in low for tok in ("v =", "i =", "q / t", "p =", "r =")
        ):
            kind = "equation"

        if kind is not None and kind not in seen_kinds:
            seen_kinds.add(kind)
            # Default candidate box placed cleanly on the page; teacher must confirm/adjust box.
            y_pos = round(min(0.75, 0.1 + len(candidates) * 0.25), 2)
            candidates.append(
                {
                    "pageNumber": int(page_number),
                    "kind": kind,
                    "titleHi": line[:80],
                    "box": [0.1, y_pos, 0.8, 0.2],
                    "extractedHint": line[:240],
                    "lineIndex": idx + 1,
                    "requiresTeacherConfirmation": True,
                }
            )
    return candidates


def compute_chapter_coverage_ledger(
    job_row: sqlite3.Row,
    items: list[dict[str, Any]],
    package_bytes: int = 0,
) -> dict[str, Any]:
    total_pages = int(job_row["total_pages"])
    pages_examined_list = json.loads(job_row["pages_examined_json"])
    pages_examined = len(set(pages_examined_list))
    candidates_count = len(items)
    educator_expected = int(job_row["educator_expected_elements"])
    review_minutes = float(job_row["review_minutes"])
    educator_missing = json.loads(job_row["missing_notes_json"])

    published_objects = sum(1 for item in items if item["status"] == "reviewed")
    item_gaps = [
        f"p{item['pageNumber']}:{item['regionId']} ({item['status']})"
        for item in items
        if item["status"] in ("failed", "unsupported", "queued", "processing", "ready_for_review")
    ]
    missing_or_unsupported = list(dict.fromkeys([*educator_missing, *item_gaps]))

    # Never mark a complete chapter unless educator-defined expected inventory is satisfied.
    is_complete = (
        educator_expected > 0
        and published_objects >= educator_expected
        and total_pages > 0
        and pages_examined >= total_pages
        and len(missing_or_unsupported) == 0
    )
    return {
        "totalPagesInFile": total_pages,
        "pagesExamined": pages_examined,
        "candidatesIdentified": candidates_count,
        "educatorExpectedElements": educator_expected,
        "publishedObjects": published_objects,
        "missingOrUnsupported": missing_or_unsupported,
        "reviewMinutes": review_minutes,
        "packageBytes": int(package_bytes),
        "isCompleteChapter": is_complete,
        "scopeLabelHi": COMPLETE_SCOPE_HI if is_complete else PARTIAL_SCOPE_HI,
        "scopeLabelEn": COMPLETE_SCOPE_EN if is_complete else PARTIAL_SCOPE_EN,
    }


def _serialize_chapter_item(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "regionId": row["region_id"],
        "jobId": row["job_id"],
        "pageNumber": int(row["page_number"]),
        "kind": row["kind"],
        "titleHi": row["title_hi"],
        "box": json.loads(row["box_json"]),
        "readingOrder": int(row["reading_order"]),
        "status": row["status"],
        "errorDetail": row["error_detail"],
        "contentHash": row["content_hash"],
        "reusedFromRegionId": row["reused_from_region_id"],
        "extractedHint": row["extracted_hint"],
        "payload": json.loads(row["payload_json"]) if row["payload_json"] else None,
        "updatedAt": row["updated_at"],
    }


def _serialize_chapter_job(conn: sqlite3.Connection, job_row: sqlite3.Row) -> dict[str, Any]:
    item_rows = conn.execute(
        """
        SELECT * FROM chapter_queue_items
        WHERE job_id = ?
        ORDER BY reading_order ASC, page_number ASC, region_id ASC
        """,
        (job_row["job_id"],),
    ).fetchall()
    items = [_serialize_chapter_item(r) for r in item_rows]
    pkg_bytes = 0
    if job_row["published_pack_id"] and job_row["latest_version"]:
        ver_row = conn.execute(
            "SELECT pack_json FROM published_versions WHERE pack_id = ? AND version = ?",
            (job_row["published_pack_id"], int(job_row["latest_version"])),
        ).fetchone()
        if ver_row:
            pkg_bytes = len(ver_row["pack_json"].encode("utf-8"))
    ledger = compute_chapter_coverage_ledger(job_row, items, package_bytes=pkg_bytes)
    return {
        "jobId": job_row["job_id"],
        "docId": job_row["doc_id"],
        "titleHi": job_row["title_hi"],
        "titleEn": job_row["title_en"],
        "totalPages": int(job_row["total_pages"]),
        "pagesExaminedList": json.loads(job_row["pages_examined_json"]),
        "educatorExpectedElements": int(job_row["educator_expected_elements"]),
        "reviewMinutes": float(job_row["review_minutes"]),
        "missingNotes": json.loads(job_row["missing_notes_json"]),
        "publishedPackId": job_row["published_pack_id"],
        "latestVersion": job_row["latest_version"],
        "createdAt": job_row["created_at"],
        "updatedAt": job_row["updated_at"],
        "items": items,
        "coverage": ledger,
    }


def create_chapter_job(
    doc_id: str,
    title_hi: str,
    title_en: str,
    total_pages: int,
    educator_expected_elements: int = 0,
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    init_db(db_path)
    job_id = f"chap_{secrets.token_hex(6)}"
    now = _utc_now_iso()
    with closing(_connect(db_path)) as conn:
        with conn:
            conn.execute(
                """
                INSERT INTO chapter_jobs (
                    job_id, doc_id, title_hi, title_en, total_pages,
                    pages_examined_json, educator_expected_elements, review_minutes,
                    missing_notes_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, '[]', ?, 0, '[]', ?, ?)
                """,
                (
                    job_id,
                    doc_id,
                    title_hi.strip(),
                    title_en.strip(),
                    max(0, int(total_pages)),
                    max(0, int(educator_expected_elements)),
                    now,
                    now,
                ),
            )
        row = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        assert row is not None
        return _serialize_chapter_job(conn, row)


def list_chapter_jobs(db_path: Path = DB_PATH) -> list[dict[str, Any]]:
    init_db(db_path)
    with closing(_connect(db_path)) as conn:
        rows = conn.execute("SELECT * FROM chapter_jobs ORDER BY updated_at DESC").fetchall()
        return [_serialize_chapter_job(conn, row) for row in rows]


def get_chapter_job(job_id: str, db_path: Path = DB_PATH) -> dict[str, Any]:
    init_db(db_path)
    with closing(_connect(db_path)) as conn:
        row = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        if row is None:
            raise ReviewNotFoundError(f"Chapter job '{job_id}' not found.")
        return _serialize_chapter_job(conn, row)


def record_chapter_page_examined(
    job_id: str,
    page_number: int,
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    init_db(db_path)
    now = _utc_now_iso()
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        if row is None:
            raise ReviewNotFoundError(f"Chapter job '{job_id}' not found.")
        pages = sorted(set(json.loads(row["pages_examined_json"]) + [int(page_number)]))
        conn.execute(
            "UPDATE chapter_jobs SET pages_examined_json = ?, updated_at = ? WHERE job_id = ?",
            (json.dumps(pages), now, job_id),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        assert updated is not None
        return _serialize_chapter_job(conn, updated)


def upsert_chapter_region(
    job_id: str,
    page_number: int,
    kind: str,
    title_hi: str,
    box: list[float],
    reading_order: int,
    extracted_hint: str = "",
    region_id: str | None = None,
    payload: dict[str, Any] | None = None,
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    if kind not in ALLOWED_REGION_KINDS:
        raise ValueError(f"Unsupported region kind '{kind}'.")
    init_db(db_path)
    now = _utc_now_iso()
    rid = region_id.strip() if region_id and is_stable_id(region_id.strip()) else f"reg_{secrets.token_hex(5)}"
    content_hash = _compute_region_content_hash(page_number, kind, box, extracted_hint)

    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        job_row = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        if job_row is None:
            raise ReviewNotFoundError(f"Chapter job '{job_id}' not found.")
        pages = sorted(set(json.loads(job_row["pages_examined_json"]) + [int(page_number)]))
        conn.execute(
            "UPDATE chapter_jobs SET pages_examined_json = ?, updated_at = ? WHERE job_id = ?",
            (json.dumps(pages), now, job_id),
        )
        conn.execute(
            """
            INSERT INTO chapter_queue_items (
                region_id, job_id, page_number, kind, title_hi, box_json,
                reading_order, status, error_detail, content_hash,
                reused_from_region_id, extracted_hint, payload_json, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', NULL, ?, NULL, ?, ?, ?)
            ON CONFLICT(region_id) DO UPDATE SET
                page_number = excluded.page_number,
                kind = excluded.kind,
                title_hi = excluded.title_hi,
                box_json = excluded.box_json,
                reading_order = excluded.reading_order,
                content_hash = excluded.content_hash,
                extracted_hint = excluded.extracted_hint,
                payload_json = COALESCE(excluded.payload_json, chapter_queue_items.payload_json),
                status = 'queued',
                error_detail = NULL,
                updated_at = excluded.updated_at
            """,
            (
                rid,
                job_id,
                int(page_number),
                kind,
                title_hi.strip(),
                json.dumps([round(float(v), 4) for v in box]),
                max(1, int(reading_order)),
                content_hash,
                extracted_hint.strip()[:400],
                json.dumps(payload, ensure_ascii=False) if payload is not None else None,
                now,
            ),
        )
        conn.commit()
        updated_job = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        assert updated_job is not None
        return _serialize_chapter_job(conn, updated_job)


def update_chapter_ledger(
    job_id: str,
    educator_expected_elements: int,
    review_minutes: float,
    missing_notes: list[str],
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    init_db(db_path)
    now = _utc_now_iso()
    cleaned_notes = [str(n).strip() for n in missing_notes if str(n).strip()][:50]
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        if row is None:
            raise ReviewNotFoundError(f"Chapter job '{job_id}' not found.")
        conn.execute(
            """
            UPDATE chapter_jobs
            SET educator_expected_elements = ?, review_minutes = ?, missing_notes_json = ?, updated_at = ?
            WHERE job_id = ?
            """,
            (max(0, int(educator_expected_elements)), max(0.0, float(review_minutes)), json.dumps(cleaned_notes, ensure_ascii=False), now, job_id),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        assert updated is not None
        return _serialize_chapter_job(conn, updated)


def process_next_chapter_item(
    job_id: str,
    processor_fn: Any = None,
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    """Sequentially process exactly ONE queued item; reuse unchanged reviewed items; isolate errors."""
    init_db(db_path)
    now = _utc_now_iso()
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        job_row = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        if job_row is None:
            raise ReviewNotFoundError(f"Chapter job '{job_id}' not found.")

        next_row = conn.execute(
            """
            SELECT * FROM chapter_queue_items
            WHERE job_id = ? AND status = 'queued'
            ORDER BY reading_order ASC, page_number ASC, region_id ASC
            LIMIT 1
            """,
            (job_id,),
        ).fetchone()
        if next_row is None:
            conn.commit()
            return {"processed": None, "job": _serialize_chapter_job(conn, job_row)}

        # Reuse an unchanged previously reviewed item matching the same content hash.
        reusable = conn.execute(
            """
            SELECT region_id, payload_json FROM chapter_queue_items
            WHERE content_hash = ? AND status = 'reviewed' AND payload_json IS NOT NULL
              AND region_id != ?
            LIMIT 1
            """,
            (next_row["content_hash"], next_row["region_id"]),
        ).fetchone()
        if reusable is not None:
            conn.execute(
                """
                UPDATE chapter_queue_items
                SET status = 'reviewed', reused_from_region_id = ?, payload_json = ?,
                    error_detail = NULL, updated_at = ?
                WHERE region_id = ?
                """,
                (reusable["region_id"], reusable["payload_json"], now, next_row["region_id"]),
            )
            conn.execute("UPDATE chapter_jobs SET updated_at = ? WHERE job_id = ?", (now, job_id))
            conn.commit()
            done_row = conn.execute("SELECT * FROM chapter_queue_items WHERE region_id = ?", (next_row["region_id"],)).fetchone()
            return {
                "processed": _serialize_chapter_item(done_row),
                "reused": True,
                "job": _serialize_chapter_job(conn, job_row),
            }

        item_dict = _serialize_chapter_item(next_row)
        conn.execute(
            "UPDATE chapter_queue_items SET status = 'processing', updated_at = ? WHERE region_id = ?",
            (now, next_row["region_id"]),
        )
        conn.commit()

    # Run outside transaction so failure on one page/region never corrupts sibling state.
    try:
        if processor_fn is not None:
            result_payload = processor_fn(item_dict)
            next_status = "ready_for_review"
            error_detail = None
        elif item_dict["payload"] is not None:
            result_payload = item_dict["payload"]
            next_status = "ready_for_review"
            error_detail = None
        else:
            result_payload = None
            next_status = "ready_for_review"
            error_detail = None
    except Exception as exc:
        result_payload = item_dict["payload"]
        next_status = "failed"
        error_detail = str(exc)[:300]

    done_now = _utc_now_iso()
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        conn.execute(
            """
            UPDATE chapter_queue_items
            SET status = ?, error_detail = ?, payload_json = ?, updated_at = ?
            WHERE region_id = ?
            """,
            (
                next_status,
                error_detail,
                json.dumps(result_payload, ensure_ascii=False) if result_payload is not None else None,
                done_now,
                item_dict["regionId"],
            ),
        )
        conn.execute("UPDATE chapter_jobs SET updated_at = ? WHERE job_id = ?", (done_now, job_id))
        conn.commit()
        updated_item = conn.execute("SELECT * FROM chapter_queue_items WHERE region_id = ?", (item_dict["regionId"],)).fetchone()
        updated_job = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        assert updated_item is not None and updated_job is not None
        return {
            "processed": _serialize_chapter_item(updated_item),
            "reused": False,
            "job": _serialize_chapter_job(conn, updated_job),
        }


def retry_chapter_item(job_id: str, region_id: str, db_path: Path = DB_PATH) -> dict[str, Any]:
    init_db(db_path)
    now = _utc_now_iso()
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute(
            "SELECT * FROM chapter_queue_items WHERE job_id = ? AND region_id = ?",
            (job_id, region_id),
        ).fetchone()
        if row is None:
            raise ReviewNotFoundError(f"Region '{region_id}' not found in chapter job '{job_id}'.")
        conn.execute(
            "UPDATE chapter_queue_items SET status = 'queued', error_detail = NULL, updated_at = ? WHERE region_id = ?",
            (now, region_id),
        )
        conn.execute("UPDATE chapter_jobs SET updated_at = ? WHERE job_id = ?", (now, job_id))
        conn.commit()
        updated_job = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        assert updated_job is not None
        return _serialize_chapter_job(conn, updated_job)


def approve_chapter_item(
    job_id: str,
    region_id: str,
    payload: dict[str, Any],
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    """Validate and save human-approved payload for a circuit, graph, or equation region."""
    from models import Diagram, EquationSection, GraphSection

    init_db(db_path)
    now = _utc_now_iso()
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        row = conn.execute(
            "SELECT * FROM chapter_queue_items WHERE job_id = ? AND region_id = ?",
            (job_id, region_id),
        ).fetchone()
        if row is None:
            raise ReviewNotFoundError(f"Region '{region_id}' not found in chapter job '{job_id}'.")
        kind = row["kind"]
        # Use separate strict schemas for circuit, graph, and formula items before approval.
        if kind == "circuit":
            validated = Diagram.model_validate(payload).model_dump()
        elif kind == "graph":
            validated = GraphSection.model_validate(payload).model_dump()
        elif kind == "equation":
            validated = EquationSection.model_validate(payload).model_dump()
        else:
            validated = payload
        conn.execute(
            """
            UPDATE chapter_queue_items
            SET status = 'reviewed', payload_json = ?, error_detail = NULL, updated_at = ?
            WHERE region_id = ?
            """,
            (json.dumps(validated, ensure_ascii=False), now, region_id),
        )
        conn.execute("UPDATE chapter_jobs SET updated_at = ? WHERE job_id = ?", (now, job_id))
        conn.commit()
        updated_job = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        assert updated_job is not None
        return _serialize_chapter_job(conn, updated_job)


def publish_chapter_pack(
    job_id: str,
    overview_hi: str,
    approval_confirmed: bool,
    actor_role: str = "teacher_reviewer",
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    """Assemble reviewed chapter items into one immutable versioned pack in published_packs."""
    if not approval_confirmed:
        raise PublishBlockedError(
            "Human approval confirmation is required before releasing a chapter pack.",
            validation={"issues": [], "blockingCount": 1, "canPublish": False},
        )
    init_db(db_path)
    now = _utc_now_iso()
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE;")
        job_row = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        if job_row is None:
            raise ReviewNotFoundError(f"Chapter job '{job_id}' not found.")
        item_rows = conn.execute(
            """
            SELECT * FROM chapter_queue_items
            WHERE job_id = ? AND status = 'reviewed' AND payload_json IS NOT NULL
            ORDER BY reading_order ASC, page_number ASC, region_id ASC
            """,
            (job_id,),
        ).fetchall()
        all_rows = conn.execute(
            "SELECT * FROM chapter_queue_items WHERE job_id = ?", (job_id,)
        ).fetchall()
        all_items = [_serialize_chapter_item(r) for r in all_rows]
        reviewed_items = [_serialize_chapter_item(r) for r in item_rows]

        circuit_item = next((it for it in reviewed_items if it["kind"] == "circuit"), None)
        if circuit_item is None:
            raise PublishBlockedError(
                "At least one reviewed circuit diagram region is required to assemble the chapter pack.",
                validation={"issues": [], "blockingCount": 1, "canPublish": False},
            )
        graph_item = next((it for it in reviewed_items if it["kind"] == "graph"), None)
        equation_item = next((it for it in reviewed_items if it["kind"] == "equation"), None)

        sections: list[dict[str, Any]] = []
        order_num = 1
        sections.append(
            {
                "id": "sec_overview",
                "kind": "overview",
                "titleHi": "अध्याय परिचय",
                "titleEn": "Chapter overview",
                "order": order_num,
                "itemId": "overview",
                "sourcePage": None,
                "cropBox": None,
                "summaryHi": overview_hi.strip()[:240],
            }
        )
        for it in reviewed_items:
            order_num += 1
            sec_kind = "diagram" if it["kind"] == "circuit" else it["kind"]
            if sec_kind not in ("diagram", "graph", "equation", "practice", "summary"):
                sec_kind = "summary"
            target_id = (
                it["payload"].get("id", it["regionId"])
                if sec_kind == "diagram" and isinstance(it["payload"], dict)
                else sec_kind
            )
            sections.append(
                {
                    "id": f"sec_{it['regionId']}",
                    "kind": sec_kind,
                    "titleHi": it["titleHi"],
                    "titleEn": it["titleHi"],
                    "order": order_num,
                    "itemId": target_id,
                    "sourcePage": it["pageNumber"],
                    "cropBox": tuple(it["box"]),
                    "summaryHi": it["extractedHint"] or None,
                }
            )

        pack_id = job_row["published_pack_id"] or f"pack_{secrets.token_hex(8)}"
        next_version = int(job_row["latest_version"] or 0) + 1
        version_tag = f"{next_version}.0.0"

        # Compute preliminary ledger then finalize exact serialized byte length.
        ledger = compute_chapter_coverage_ledger(job_row, all_items, package_bytes=0)
        raw_pack = {
            "id": pack_id,
            "schemaVersion": "1.0",
            "version": version_tag,
            "titleHi": job_row["title_hi"],
            "titleEn": job_row["title_en"],
            "source": f"Teacher-reviewed chapter assembly ({ledger['scopeLabelEn']}; raw PDF pages kept private).",
            "provenance": "reviewed_pack",
            "overviewHi": overview_hi.strip(),
            "chapter": job_row["title_hi"],
            "sourcePage": circuit_item["pageNumber"],
            "reviewStatus": "human_reviewed",
            "isOriginalDemo": False,
            "diagram": circuit_item["payload"],
            "graph": graph_item["payload"] if graph_item else None,
            "equation": equation_item["payload"] if equation_item else None,
            "practice": None,
            "evidence": None,
            "assets": None,
            "sections": sections,
            "coverage": ledger,
        }
        pack_model = LessonPack.model_validate(raw_pack)
        raw_pack["coverage"]["packageBytes"] = len(pack_model.model_dump_json().encode("utf-8"))
        pack_model = LessonPack.model_validate(raw_pack)
        raw_pack["coverage"]["packageBytes"] = len(pack_model.model_dump_json().encode("utf-8"))
        pack_model = LessonPack.model_validate(raw_pack)
        pack_json = pack_model.model_dump_json()

        existing_pack = conn.execute(
            "SELECT pack_id FROM published_packs WHERE pack_id = ?", (pack_id,)
        ).fetchone()
        if existing_pack is None:
            draft_anchor = f"chapter_{job_id}"
            conn.execute(
                """
                INSERT OR IGNORE INTO review_drafts (
                    draft_id, provenance, status, revision, source_json, content_json,
                    approval_json, audio_valid, questions_valid, created_at, updated_at
                ) VALUES (?, 'reviewed_pack', 'published', 1, '{}', '{}', ?, 0, 0, ?, ?)
                """,
                (draft_anchor, json.dumps({"actorRole": _normalize_role(actor_role), "timestamp": now}), now, now),
            )
            conn.execute(
                """
                INSERT INTO published_packs (pack_id, draft_id, latest_version, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (pack_id, draft_anchor, next_version, now, now),
            )
        else:
            conn.execute(
                "UPDATE published_packs SET latest_version = ?, updated_at = ? WHERE pack_id = ?",
                (next_version, now, pack_id),
            )

        conn.execute(
            """
            INSERT INTO published_versions (pack_id, version, schema_version, created_at, pack_json, asset_manifest_json)
            VALUES (?, ?, '1.0', ?, ?, '[]')
            """,
            (pack_id, next_version, now, pack_json),
        )
        conn.execute(
            """
            UPDATE chapter_jobs
            SET published_pack_id = ?, latest_version = ?, updated_at = ?
            WHERE job_id = ?
            """,
            (pack_id, next_version, now, job_id),
        )
        conn.commit()
        updated_job = conn.execute("SELECT * FROM chapter_jobs WHERE job_id = ?", (job_id,)).fetchone()
        assert updated_job is not None
        return {
            "packId": pack_id,
            "version": next_version,
            "versionTag": version_tag,
            "coverage": raw_pack["coverage"],
            "job": _serialize_chapter_job(conn, updated_job),
        }


def compute_optional_cost_summary(
    ocr_inr: float | None = None,
    generation_inr: float | None = None,
    speech_inr: float | None = None,
    compute_inr: float | None = None,
    reuse_count: int | None = None,
    metered_speech_chars: int | None = None,
) -> dict[str, Any]:
    """Summarize metered spend and reuse without inventing defaults for unknown costs."""
    def _clean_cost(val: float | None) -> float | None:
        if val is None:
            return None
        fval = float(val)
        return round(fval, 4) if fval >= 0 else None

    c_ocr = _clean_cost(ocr_inr)
    c_gen = _clean_cost(generation_inr)
    c_speech = _clean_cost(speech_inr)
    c_compute = _clean_cost(compute_inr)
    known_parts = [c for c in (c_ocr, c_gen, c_speech, c_compute) if c is not None]
    known_total = round(sum(known_parts), 4) if known_parts else None
    all_known = all(c is not None for c in (c_ocr, c_gen, c_speech, c_compute))
    valid_reuse = int(reuse_count) if reuse_count is not None and int(reuse_count) > 0 else None
    per_reuse_known_only = (
        round(known_total / valid_reuse, 4)
        if known_total is not None and valid_reuse is not None
        else None
    )

    return {
        "ocrInr": c_ocr,
        "generationInr": c_gen,
        "speechInr": c_speech,
        "computeInr": c_compute,
        "meteredSpeechCharsInDb": metered_speech_chars,
        "allCategoriesKnown": all_known,
        "knownMeteredSubtotalInr": known_total,
        "unknownCategories": [
            name
            for name, val in (
                ("ocrInr", c_ocr),
                ("generationInr", c_gen),
                ("speechInr", c_speech),
                ("computeInr", c_compute),
            )
            if val is None
        ],
        "reuseCount": valid_reuse,
        "knownCostPerReuseInr": per_reuse_known_only,
        "illustrationOnly": {
            "isGuarantee": False,
            "exampleTotalInr": 50.0,
            "exampleLearners": 1000,
            "examplePerLearnerInr": round(50.0 / 1000, 4),
            "note": (
                "Illustration only (NOT a price quote or paise guarantee): "
                "₹50 / 1,000 = ₹0.05 for one chapter per learner. "
                "Human review, hosting, distribution, and tutoring costs are separate."
            ),
        },
    }


def build_teacher_evidence_report(
    draft_id: str,
    ocr_inr: float | None = None,
    generation_inr: float | None = None,
    speech_inr: float | None = None,
    compute_inr: float | None = None,
    reuse_count: int | None = None,
    db_path: Path = DB_PATH,
) -> dict[str, Any]:
    """Build an anonymous, secret-free, teacher-only evidence snapshot from recorded fields only."""
    if not is_stable_id(draft_id):
        raise ReviewNotFoundError("Invalid draft ID.")
    init_db(db_path)

    with closing(_connect(db_path)) as conn:
        row = conn.execute(
            "SELECT * FROM review_drafts WHERE draft_id = ?",
            (draft_id,),
        ).fetchone()
        if row is None:
            raise ReviewNotFoundError(f"Review draft '{draft_id}' not found.")

        history_rows = conn.execute(
            """
            SELECT revision, action, actor_role, timestamp, summary
            FROM review_history
            WHERE draft_id = ?
            ORDER BY revision ASC, history_id ASC
            """,
            (draft_id,),
        ).fetchall()

        clip_row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_clips,
                SUM(CASE WHEN review_status = 'approved' AND permitted = 1 THEN 1 ELSE 0 END) AS approved_clips,
                COALESCE(SUM(paid_chars), 0) AS paid_chars
            FROM audio_clips
            WHERE draft_id = ?
            """,
            (draft_id,),
        ).fetchone()

        pub_row = conn.execute(
            "SELECT pack_id, latest_version FROM published_packs WHERE draft_id = ?",
            (draft_id,),
        ).fetchone()

        published_output: dict[str, Any] | None = None
        pack_bytes: int | None = None
        published_coverage: dict[str, Any] | None = None
        if pub_row is not None:
            pack_id = pub_row["pack_id"]
            latest_ver = int(pub_row["latest_version"])
            ver_row = conn.execute(
                "SELECT pack_json, asset_manifest_json FROM published_versions WHERE pack_id = ? AND version = ?",
                (pack_id, latest_ver),
            ).fetchone()
            if ver_row is not None:
                raw_json = ver_row["pack_json"]
                pack_bytes = len(raw_json.encode("utf-8"))
                parsed_pack = json.loads(raw_json)
                manifest = json.loads(ver_row["asset_manifest_json"])
                published_coverage = parsed_pack.get("coverage")
                published_output = {
                    "packId": pack_id,
                    "version": latest_ver,
                    "versionTag": parsed_pack.get("version"),
                    "provenance": parsed_pack.get("provenance"),
                    "partCount": len(parsed_pack.get("diagram", {}).get("parts", [])),
                    "linkCount": len(parsed_pack.get("diagram", {}).get("links", [])),
                    "publishedAssetCount": len(manifest),
                    "packBytes": pack_bytes,
                }

    # Redact sourceDocId, cropImageBase64, storage paths, tokens, and unauthorised clip data.
    source = json.loads(row["source_json"])
    content = json.loads(row["content_json"])
    approval = json.loads(row["approval_json"]) if row["approval_json"] else None
    validation = check_review_content(
        content, allowed_evidence_refs=source.get("allowedEvidenceRefs")
    )

    parts = content.get("parts") or []
    connections = content.get("connections") or []
    unresolved = content.get("unresolvedItems") or []

    # Never substitute 0 for unrecorded telemetry; leave unknown/unmeasured metrics as None.
    raw_inf_sec = source.get("elapsedSeconds")
    inference_seconds = (
        round(float(raw_inf_sec), 3)
        if isinstance(raw_inf_sec, (int, float)) and not isinstance(raw_inf_sec, bool)
        else None
    )
    raw_prep_sec = source.get("preparationSeconds")
    preparation_seconds = (
        round(float(raw_prep_sec), 3)
        if isinstance(raw_prep_sec, (int, float)) and not isinstance(raw_prep_sec, bool)
        else None
    )
    raw_rev_min = source.get("reviewMinutes")
    review_minutes = (
        round(float(raw_rev_min), 2)
        if isinstance(raw_rev_min, (int, float)) and not isinstance(raw_rev_min, bool)
        else None
    )

    paid_chars_recorded = int(clip_row["paid_chars"]) if clip_row else None
    cost_summary = compute_optional_cost_summary(
        ocr_inr=ocr_inr,
        generation_inr=generation_inr,
        speech_inr=speech_inr,
        compute_inr=compute_inr,
        reuse_count=reuse_count,
        metered_speech_chars=paid_chars_recorded,
    )

    return {
        "schema": "teacher_evidence_export_v1",
        "exportAudience": "teacher_only",
        "anonymized": True,
        "draftId": draft_id,
        "inputRegion": {
            "sourcePage": source.get("sourcePage"),
            "figureRef": source.get("figureRef"),
            "edition": source.get("edition"),
            "cropBox": source.get("cropBox"),
        },
        "modelAndOrigin": {
            "modelTag": source.get("modelTag"),
            "operationOrigin": row["provenance"],
            "cacheHit": source.get("cacheHit"),
        },
        "extractedSummary": {
            "partCount": len(parts),
            "edgeCount": len(connections),
            "parts": [{"id": p.get("id"), "kind": p.get("kind"), "nameHi": p.get("nameHi")} for p in parts],
            "edges": [{"id": c.get("id"), "fromId": c.get("fromId"), "toId": c.get("toId")} for c in connections],
            "unresolvedFlags": list(unresolved),
        },
        "measuredTelemetry": {
            "preparationSeconds": preparation_seconds,
            "inferenceSeconds": inference_seconds,
            "reviewMinutes": review_minutes,
            "packBytes": pack_bytes,
            "deviceStartupMs": None,
            "successfulOfflineTasks": None,
            "missingNote": "Null values mean pending or not measured — never defaulted to zero.",
        },
        "manualWork": {
            "reviewEditCount": len(history_rows),
            "edits": [
                {
                    "revision": int(h["revision"]),
                    "action": h["action"],
                    "actorRole": h["actor_role"],
                    "timestamp": h["timestamp"],
                    "summary": h["summary"],
                }
                for h in history_rows
            ],
            "humanApprovalRecorded": bool(approval),
            "approvedClipCount": int(clip_row["approved_clips"] or 0) if clip_row else 0,
            "reviewMinutes": review_minutes,
        },
        "automatedChecks": {
            "blockingIssueCount": validation["blockingCount"],
            "warningIssueCount": validation["warningCount"],
            "canPublishByRules": validation["canPublish"],
            "simpleLoopSimulationEligible": validation["simpleLoop"]["simulationEligible"],
            "note": "Automated rule checks never prove visual truth against the source PDF.",
        },
        "learnerOutcomes": {
            "summaryLabel": "No participant results yet",
            "completePairCount": 0,
            "deviceStartupMs": None,
            "successfulOfflineTasks": None,
        },
        "publishedOutput": published_output,
        "coverageAndOmissions": published_coverage or {
            "status": "unpublished_draft",
            "omissions": list(unresolved),
        },
        "costSummary": cost_summary,
        "reuseAndPartnerships": {
            "crossSchoolReuseNote": (
                "An immutable approved pack can be shared across schools using the same chapter "
                "edition without re-running generation; additional languages require fresh human "
                "translation review, audio recording rights, and accessibility QA."
            ),
            "externalPartnerships": "None claimed (no existing DIKSHA or Sugamya partnerships).",
        },
    }
