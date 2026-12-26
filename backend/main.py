"""FastAPI entry point serving validated lesson packs and optional local studio routes."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import os
import secrets
from collections.abc import Callable
from pathlib import Path

from fastapi import APIRouter, Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

from ai import (
    DEFAULT_MODEL_TAG,
    DEFAULT_TIMEOUT_SECONDS,
    MAX_CONTEXT_CHARS,
    InvalidAIOutputError,
    LocalAIError,
    MissingModelError,
    ModelTimeoutError,
    OllamaRequestError,
    OversizedOutputError,
    StudioDraftRecord,
    UnsupportedModelError,
    generate_studio_draft,
)
from models import HealthResponse, LessonPack, PackSummary, PublishedVersionInfo
from pdf import (
    MAX_PDF_BYTES,
    MAX_REQUEST_BYTES,
    RUNTIME_DIR,
    PDFCropInvalidError,
    PDFEncryptedError,
    PDFError,
    PDFInvalidError,
    PDFNotFoundError,
    PDFPageOutOfRangeError,
    PDFTimeoutError,
    PDFTooLargeError,
    PDFUnsupportedLayoutError,
    crop_page,
    delete_document,
    ensure_runtime_dir,
    render_page,
    save_validated_pdf,
)
from store import (
    DB_PATH,
    PackNotFoundError,
    PublishBlockedError,
    ReviewNotFoundError,
    RevisionConflictError,
    StoreError,
    create_review_draft,
    get_published_asset_bytes,
    get_published_pack,
    get_review,
    list_published_pack_summaries,
    list_published_pack_versions,
    list_reviews,
    publish_review,
    revert_published_pack_latest,
    save_review_revision,
    seed_fault_demo_draft,
)

# Resolve relative to this module so starting uvicorn from another folder still works.
SAMPLE_PACK_PATH = Path(__file__).resolve().parent / "sample.json"
MIN_STUDIO_TOKEN_LENGTH = 24
MAX_DRAFT_CACHE_ENTRIES = 32
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "testclient"})


class CropRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pageNumber: int
    box: list[float]


class DraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    docId: str = Field(min_length=32, max_length=32)
    pageNumber: int = Field(ge=1)
    box: list[float] = Field(min_length=4, max_length=4)
    nearbyContext: str = Field(default="", max_length=MAX_CONTEXT_CHARS)
    bypassCache: bool = False


class CreateReviewFromDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    draftId: str = Field(min_length=1, max_length=64)
    provenance: str = Field(min_length=1, max_length=48)
    source: dict
    content: dict
    actorRole: str = "content_author"
    summary: str = "Saved draft to SQLite for human review."


class SaveReviewRevisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expectedRevision: int = Field(ge=1)
    actorRole: str = "teacher_reviewer"
    summary: str = Field(default="Edited draft content.", max_length=300)
    content: dict


class PublishReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expectedRevision: int = Field(ge=1)
    actorRole: str = "teacher_reviewer"
    note: str = Field(default="", max_length=400)
    checklist: dict[str, bool]
    allowDisplayArtwork: bool = False


class RevertPackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    targetVersion: int = Field(ge=1)
    actorRole: str = "teacher_reviewer"
    note: str = Field(default="", max_length=400)


def load_lesson_packs(fixture_paths: list[Path]) -> dict[str, LessonPack]:
    """Load and strictly validate each JSON fixture file, keyed by pack ID."""
    packs: dict[str, LessonPack] = {}
    for path in fixture_paths:
        raw_text = path.read_text(encoding="utf-8")
        raw_data = json.loads(raw_text)
        pack = LessonPack.model_validate(raw_data)
        if pack.id in packs:
            raise ValueError(f"Duplicate lesson pack ID '{pack.id}' in '{path.name}'.")
        packs[pack.id] = pack
    return packs


def summarize_pack(pack: LessonPack) -> PackSummary:
    return PackSummary(
        id=pack.id,
        schemaVersion=pack.schemaVersion,
        version=pack.version,
        titleHi=pack.titleHi,
        titleEn=pack.titleEn,
        source=pack.source,
        provenance=pack.provenance,
        overviewHi=pack.overviewHi,
        partCount=len(pack.diagram.parts),
        latestVersion=1 if pack.provenance == "original_demo" else None,
        isOriginalDemo=pack.provenance == "original_demo",
        chapter=pack.chapter,
        sourcePage=pack.sourcePage,
        printedPage=pack.printedPage,
        figureRef=pack.figureRef,
        reviewStatus=pack.reviewStatus,
    )


def _is_studio_configured(enabled_flag: str | None, token: str | None) -> bool:
    is_enabled = (enabled_flag or "").strip().lower() in ("1", "true")
    return is_enabled and isinstance(token, str) and len(token.strip()) >= MIN_STUDIO_TOKEN_LENGTH


def _map_pdf_error(exc: PDFError) -> HTTPException:
    if isinstance(exc, PDFTooLargeError):
        return HTTPException(status_code=413, detail=str(exc))
    if isinstance(exc, PDFNotFoundError):
        return HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, PDFTimeoutError):
        return HTTPException(status_code=504, detail=str(exc))
    if isinstance(
        exc,
        (
            PDFEncryptedError,
            PDFInvalidError,
            PDFUnsupportedLayoutError,
            PDFPageOutOfRangeError,
            PDFCropInvalidError,
        ),
    ):
        return HTTPException(status_code=422, detail=str(exc))
    return HTTPException(status_code=400, detail=str(exc))


def _map_ai_error(exc: LocalAIError) -> HTTPException:
    if isinstance(exc, UnsupportedModelError):
        return HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, MissingModelError):
        return HTTPException(status_code=503, detail=str(exc))
    if isinstance(exc, ModelTimeoutError):
        return HTTPException(status_code=504, detail=str(exc))
    if isinstance(exc, (OversizedOutputError, InvalidAIOutputError)):
        return HTTPException(status_code=502, detail=str(exc))
    if isinstance(exc, OllamaRequestError):
        return HTTPException(status_code=503, detail=str(exc))
    return HTTPException(status_code=502, detail=str(exc))


def _map_store_error(exc: StoreError) -> HTTPException:
    if isinstance(exc, (ReviewNotFoundError, PackNotFoundError)):
        return HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, RevisionConflictError):
        return HTTPException(
            status_code=409,
            detail=str(exc),
        )
    if isinstance(exc, PublishBlockedError):
        return HTTPException(status_code=422, detail=str(exc))
    return HTTPException(status_code=400, detail=str(exc))


def _build_studio_router(
    expected_token: str,
    runtime_dir: Path,
    db_path: Path,
    draft_generator: Callable[..., StudioDraftRecord],
) -> APIRouter:
    # Native FastAPI max_body_size rejects oversized uploads before multipart buffering.
    router = APIRouter(prefix="/api/studio", max_body_size=MAX_REQUEST_BYTES)
    inference_semaphore = asyncio.Semaphore(1)
    draft_cache: dict[str, StudioDraftRecord] = {}

    def require_studio_bearer(request: Request) -> None:
        # Reject non-loopback callers so studio routes stay on the presenter's machine.
        client_host = request.client.host if request.client else ""
        if client_host not in LOOPBACK_HOSTS:
            raise HTTPException(
                status_code=403,
                detail="Studio authoring routes are restricted to localhost.",
            )
        if "token" in request.query_params:
            raise HTTPException(
                status_code=401,
                detail="Pass studio credentials in the Authorization Bearer header only.",
            )
        auth_header = request.headers.get("authorization", "")
        scheme, _, presented = auth_header.partition(" ")
        if scheme.lower() != "bearer" or not presented:
            raise HTTPException(status_code=401, detail="Missing Bearer token.")
        if not hmac.compare_digest(presented.strip(), expected_token):
            raise HTTPException(status_code=401, detail="Invalid Bearer token.")

    @router.post("/documents", dependencies=[Depends(require_studio_bearer)])
    async def upload_pdf(file: UploadFile = File(...)) -> dict:
        ensure_runtime_dir(runtime_dir)
        temp_path = runtime_dir / f".upload-{secrets.token_hex(12)}.tmp"
        total_bytes = 0
        try:
            # Second streamed byte cap guards against missing/spoofed Content-Length headers.
            with temp_path.open("wb") as out:
                while True:
                    chunk = await file.read(65_536)
                    if not chunk:
                        break
                    total_bytes += len(chunk)
                    if total_bytes > MAX_PDF_BYTES:
                        raise PDFTooLargeError(
                            f"PDF exceeds the {MAX_PDF_BYTES // (1024 * 1024)} MiB limit."
                        )
                    out.write(chunk)
            await file.close()
            return await asyncio.to_thread(
                save_validated_pdf,
                temp_path,
                total_bytes,
                runtime_dir=runtime_dir,
            )
        except PDFError as exc:
            temp_path.unlink(missing_ok=True)
            raise _map_pdf_error(exc) from exc
        except Exception:
            temp_path.unlink(missing_ok=True)
            raise

    @router.get(
        "/documents/{doc_id}/pages/{page_number}",
        dependencies=[Depends(require_studio_bearer)],
    )
    def get_pdf_page(doc_id: str, page_number: int) -> dict:
        try:
            return render_page(doc_id, page_number, runtime_dir=runtime_dir)
        except PDFError as exc:
            raise _map_pdf_error(exc) from exc

    @router.post(
        "/documents/{doc_id}/crop",
        dependencies=[Depends(require_studio_bearer)],
    )
    def post_pdf_crop(doc_id: str, body: CropRequest) -> dict:
        try:
            return crop_page(doc_id, body.pageNumber, body.box, runtime_dir=runtime_dir)
        except PDFError as exc:
            raise _map_pdf_error(exc) from exc

    @router.post("/drafts", dependencies=[Depends(require_studio_bearer)])
    async def post_studio_draft(body: DraftRequest) -> dict:
        # Derive the exact crop PNG and hash strictly on the server; never trust client hashes.
        try:
            crop_result = await asyncio.to_thread(
                crop_page,
                body.docId,
                body.pageNumber,
                body.box,
                runtime_dir,
            )
        except PDFError as exc:
            raise _map_pdf_error(exc) from exc

        crop_bytes = base64.b64decode(crop_result["imageBase64"])
        model_tag = os.environ.get("OLLAMA_MODEL", DEFAULT_MODEL_TAG)
        timeout_seconds = float(
            os.environ.get("OLLAMA_TIMEOUT_SECONDS", DEFAULT_TIMEOUT_SECONDS)
        )
        bounded_context = body.nearbyContext.strip()[:MAX_CONTEXT_CHARS]
        cache_key = hashlib.sha256(
            crop_bytes
            + b"\x00"
            + f"p{body.pageNumber}".encode("utf-8")
            + b"\x00"
            + bounded_context.encode("utf-8")
            + b"\x00"
            + model_tag.encode("utf-8")
        ).hexdigest()

        if not body.bypassCache and cache_key in draft_cache:
            cached = draft_cache[cache_key]
            cached_copy = cached.model_copy(
                update={
                    "status": "cached" if cached.status != "unsupported" else "unsupported",
                    "provenance": "previously_generated_draft",
                    "cacheBypassed": False,
                }
            )
            return {
                **cached_copy.model_dump(),
                "cropImageBase64": crop_result["imageBase64"],
                "cropWidth": crop_result["cropWidth"],
                "cropHeight": crop_result["cropHeight"],
            }

        # Serialize local vision inference so low-RAM laptops never run overlapping calls.
        async with inference_semaphore:
            try:
                record = await asyncio.wait_for(
                    asyncio.to_thread(
                        draft_generator,
                        crop_png_bytes=crop_bytes,
                        source_doc_id=body.docId,
                        source_page=body.pageNumber,
                        nearby_context=bounded_context,
                        edition="local-upload",
                        model_tag=model_tag,
                        timeout_seconds=timeout_seconds,
                        cache_bypassed=body.bypassCache,
                    ),
                    timeout=timeout_seconds + 2.0,
                )
            except TimeoutError as exc:
                # Leave any previous cached draft intact so the teacher can still recover it.
                raise HTTPException(
                    status_code=504,
                    detail="Local draft generation timed out.",
                ) from exc
            except LocalAIError as exc:
                raise _map_ai_error(exc) from exc
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc

        if len(draft_cache) >= MAX_DRAFT_CACHE_ENTRIES and cache_key not in draft_cache:
            oldest_key = next(iter(draft_cache))
            del draft_cache[oldest_key]
        draft_cache[cache_key] = record

        return {
            **record.model_dump(),
            "cropImageBase64": crop_result["imageBase64"],
            "cropWidth": crop_result["cropWidth"],
            "cropHeight": crop_result["cropHeight"],
        }

    @router.delete(
        "/documents/{doc_id}",
        dependencies=[Depends(require_studio_bearer)],
    )
    def remove_pdf(doc_id: str) -> dict:
        try:
            deleted = delete_document(doc_id, runtime_dir=runtime_dir)
        except PDFError as exc:
            raise _map_pdf_error(exc) from exc
        if not deleted:
            raise HTTPException(status_code=404, detail="Document not found.")
        stale_keys = [k for k, v in draft_cache.items() if v.sourceDocId == doc_id]
        for key in stale_keys:
            del draft_cache[key]
        return {"deleted": True, "docId": doc_id}

    @router.get("/reviews", dependencies=[Depends(require_studio_bearer)])
    def get_review_list() -> list[dict]:
        return list_reviews(db_path=db_path)

    @router.post("/reviews/fault-demo", dependencies=[Depends(require_studio_bearer)])
    def post_seed_fault_demo() -> dict:
        return seed_fault_demo_draft(db_path=db_path)

    @router.post("/reviews/from-draft", dependencies=[Depends(require_studio_bearer)])
    def post_create_review(body: CreateReviewFromDraftRequest) -> dict:
        allowed_prov = {
            "original_demo",
            "live_ai_draft",
            "previously_generated_draft",
            "simulated_test_data",
        }
        # Never allow incoming drafts to claim reviewed_pack before human review.
        safe_provenance = (
            body.provenance if body.provenance in allowed_prov else "previously_generated_draft"
        )
        try:
            return create_review_draft(
                draft_id=body.draftId,
                provenance=safe_provenance,
                source_meta=body.source,
                content=body.content,
                actor_role=body.actorRole,
                summary=body.summary,
                db_path=db_path,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.get("/reviews/{draft_id}", dependencies=[Depends(require_studio_bearer)])
    def get_review_detail(draft_id: str) -> dict:
        try:
            return get_review(draft_id, db_path=db_path)
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @router.put("/reviews/{draft_id}", dependencies=[Depends(require_studio_bearer)])
    def put_review_revision(draft_id: str, body: SaveReviewRevisionRequest) -> dict:
        try:
            return save_review_revision(
                draft_id=draft_id,
                expected_revision=body.expectedRevision,
                content=body.content,
                actor_role=body.actorRole,
                summary=body.summary,
                db_path=db_path,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @router.post("/reviews/{draft_id}/publish", dependencies=[Depends(require_studio_bearer)])
    def post_publish_review(draft_id: str, body: PublishReviewRequest) -> dict:
        try:
            return publish_review(
                draft_id=draft_id,
                expected_revision=body.expectedRevision,
                actor_role=body.actorRole,
                checklist=body.checklist,
                note=body.note,
                allow_display_artwork=body.allowDisplayArtwork,
                runtime_dir=runtime_dir,
                db_path=db_path,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @router.post("/packs/{pack_id}/revert", dependencies=[Depends(require_studio_bearer)])
    def post_revert_pack(pack_id: str, body: RevertPackRequest) -> dict:
        try:
            return revert_published_pack_latest(
                pack_id=pack_id,
                target_version=body.targetVersion,
                actor_role=body.actorRole,
                note=body.note,
                db_path=db_path,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    return router


def create_app(
    fixture_paths: list[Path] | None = None,
    studio_enabled: str | None = None,
    studio_token: str | None = None,
    runtime_dir: Path | None = None,
    db_path: Path | None = None,
    draft_generator: Callable[..., StudioDraftRecord] | None = None,
) -> FastAPI:
    paths = [SAMPLE_PACK_PATH] if fixture_paths is None else fixture_paths
    # Fail fast during startup if a fixture has bad boxes, broken links, or bad traversal.
    packs = load_lesson_packs(paths)
    # Public read routes need runtime_dir/db_path even when Studio authoring is disabled.
    target_runtime = RUNTIME_DIR if runtime_dir is None else runtime_dir
    target_db = DB_PATH if db_path is None else db_path

    application = FastAPI(
        title="SparshSTEM API",
        version="0.1.0",
        description="Local API serving validated Hindi STEM lesson packs.",
    )

    @application.get("/api/health", response_model=HealthResponse)
    def get_health() -> HealthResponse:
        published_count = len(list_published_pack_summaries(db_path=target_db))
        return HealthResponse(status="ok", packCount=len(packs) + published_count)

    @application.get("/api/packs", response_model=list[PackSummary])
    def list_packs() -> list[PackSummary]:
        # Keep the original demo clearly separate ahead of reviewed immutable packs.
        demo_summaries = [summarize_pack(pack) for pack in packs.values()]
        published_summaries = list_published_pack_summaries(db_path=target_db)
        return [*demo_summaries, *published_summaries]

    @application.get("/api/packs/{pack_id}", response_model=LessonPack)
    def get_pack(pack_id: str) -> LessonPack:
        pack = packs.get(pack_id)
        if pack is not None:
            return pack.model_copy(update={"isOriginalDemo": True})
        try:
            return get_published_pack(pack_id, version=None, db_path=target_db)
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @application.get("/api/packs/{pack_id}/versions", response_model=list[PublishedVersionInfo])
    def get_pack_versions(pack_id: str) -> list[PublishedVersionInfo]:
        pack = packs.get(pack_id)
        if pack is not None:
            return [
                PublishedVersionInfo(
                    version=1,
                    versionTag=pack.version,
                    schemaVersion=pack.schemaVersion,
                    createdAt="original_demo",
                    provenance=pack.provenance,
                    isLatest=True,
                    partCount=len(pack.diagram.parts),
                    assetCount=0,
                )
            ]
        try:
            return [
                PublishedVersionInfo.model_validate(item)
                for item in list_published_pack_versions(pack_id, db_path=target_db)
            ]
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @application.get("/api/packs/{pack_id}/versions/{version}", response_model=LessonPack)
    def get_pack_version(pack_id: str, version: int) -> LessonPack:
        pack = packs.get(pack_id)
        if pack is not None:
            if version == 1:
                return pack.model_copy(update={"isOriginalDemo": True})
            raise HTTPException(
                status_code=404,
                detail=f"Version {version} not found for lesson pack '{pack_id}'.",
            )
        try:
            return get_published_pack(pack_id, version=version, db_path=target_db)
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @application.get("/api/packs/{pack_id}/versions/{version}/assets/{asset_id}")
    def get_pack_asset(pack_id: str, version: int, asset_id: str) -> Response:
        try:
            data, media_type = get_published_asset_bytes(
                pack_id=pack_id,
                version=version,
                asset_id=asset_id,
                runtime_dir=target_runtime,
                db_path=target_db,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        return Response(
            content=data,
            media_type=media_type,
            headers={
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "public, max-age=31536000, immutable",
            },
        )

    # Authoring routes stay completely disabled unless explicitly opted in with a strong token.
    enabled_val = os.environ.get("STUDIO_ENABLED") if studio_enabled is None else studio_enabled
    token_val = os.environ.get("STUDIO_TOKEN") if studio_token is None else studio_token
    if _is_studio_configured(enabled_val, token_val):
        generator = generate_studio_draft if draft_generator is None else draft_generator
        application.include_router(
            _build_studio_router(token_val.strip(), target_runtime, target_db, generator)
        )

    return application


app = create_app()
