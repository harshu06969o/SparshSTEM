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

from fastapi import APIRouter, Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, ConfigDict, Field

from ai import (
    DEFAULT_DRAFT_LANGUAGE,
    DEFAULT_MODEL_TAG,
    DEFAULT_TIMEOUT_SECONDS,
    MAX_CONTEXT_CHARS,
    STUDIO_PROMPT_VERSION,
    STUDIO_SCHEMA_VERSION,
    InvalidAIOutputError,
    LocalAIError,
    MissingModelError,
    ModelTimeoutError,
    OllamaRequestError,
    OversizedOutputError,
    PracticeDraftRecord,
    StudioDraftRecord,
    UnsupportedModelError,
    generate_practice_draft,
    generate_studio_draft,
    lookup_ollama_model_digest,
    normalize_context_text,
)
from checks import check_practice_items
from models import (
    HealthResponse,
    LessonPack,
    OfflineManifestAsset,
    OfflinePackManifest,
    PackSummary,
    PracticeItem,
    PublishedVersionInfo,
)
from tutor import (
    DEFAULT_TUTOR_TIMEOUT_SECONDS,
    MAX_QUESTION_CHARS,
    RateLimitExceededError,
    TutorModelOutput,
    TutorResponse,
    answer_tutor_question,
    check_tutor_rate_limit,
)
from ocr import OCRPageResult, run_marker_ocr_for_page
from speech import (
    DEFAULT_AUDIO_CODEC,
    DEFAULT_SARVAM_MODEL,
    DEFAULT_SARVAM_SPEAKER,
    SUPPORTED_HINDI_LANGUAGE,
    SpeechAuthError,
    SpeechConfigError,
    SpeechError,
    SpeechNetworkError,
    SpeechQuotaError,
    SpeechValidationError,
    build_speech_dry_run,
    extract_review_audio_targets,
    synthesize_with_sarvam,
)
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
    load_document_meta,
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
    approve_chapter_item,
    build_draft_cache_key,
    build_teacher_evidence_report,
    clone_published_pack_to_draft,
    create_chapter_job,
    create_review_draft,
    delete_cached_drafts_for_document,
    discover_chapter_candidates,
    find_audio_clip_by_dedup_key,
    get_cached_draft,
    get_chapter_job,
    get_existing_audio_dedup_keys,
    get_published_asset_bytes,
    get_published_pack,
    get_review,
    get_staged_audio_bytes,
    list_audio_clips_for_draft,
    list_chapter_jobs,
    list_published_pack_summaries,
    list_published_pack_versions,
    list_reviews,
    process_next_chapter_item,
    prune_orphaned_draft_cache,
    publish_chapter_pack,
    publish_review,
    put_cached_draft,
    record_chapter_page_examined,
    retry_chapter_item,
    revert_published_pack_latest,
    review_staged_audio_clip,
    save_review_revision,
    seed_fault_demo_draft,
    stage_audio_clip,
    update_chapter_ledger,
    upsert_chapter_region,
)

# Resolve relative to this module so starting uvicorn from another folder still works.
SAMPLE_PACK_PATH = Path(__file__).resolve().parent / "sample.json"
DEFAULT_DIST_DIR = Path(__file__).resolve().parent.parent / "frontend" / "dist"
MIN_STUDIO_TOKEN_LENGTH = 24
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "testclient"})


class CropRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pageNumber: int
    box: list[float]


class OCRRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pageNumber: int = Field(ge=1)


class DraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    docId: str = Field(min_length=32, max_length=32)
    pageNumber: int = Field(ge=1)
    box: list[float] = Field(min_length=4, max_length=4)
    nearbyContext: str = Field(default="", max_length=MAX_CONTEXT_CHARS)
    edition: str = Field(default="local-upload", min_length=1, max_length=64)
    language: str = Field(default=DEFAULT_DRAFT_LANGUAGE, min_length=2, max_length=12)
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


class ClonePackDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sourceVersion: int | None = Field(default=None, ge=1)
    actorRole: str = "teacher_reviewer"


class AudioDryRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    draftId: str = Field(min_length=1, max_length=64)
    model: str = DEFAULT_SARVAM_MODEL
    speaker: str = DEFAULT_SARVAM_SPEAKER
    languageCode: str = SUPPORTED_HINDI_LANGUAGE
    codec: str = DEFAULT_AUDIO_CODEC


class AudioSynthesizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    draftId: str = Field(min_length=1, max_length=64)
    clipId: str = Field(min_length=1, max_length=64)
    model: str = DEFAULT_SARVAM_MODEL
    speaker: str = DEFAULT_SARVAM_SPEAKER
    languageCode: str = SUPPORTED_HINDI_LANGUAGE
    codec: str = DEFAULT_AUDIO_CODEC
    confirmBillable: bool = False
    actorRole: str = "content_author"


class AudioClipReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: str = Field(min_length=1, max_length=16)
    permitted: bool = False
    actorRole: str = "teacher_reviewer"
    note: str = Field(default="", max_length=300)


class PracticeDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    modelTag: str | None = Field(default=None, max_length=48)


class PracticeImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expectedRevision: int = Field(ge=1)
    actorRole: str = "teacher_reviewer"
    summary: str = Field(default="Imported original teacher practice questions.", max_length=300)
    questions: list[dict] = Field(min_length=1, max_length=12)


class TutorRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Bounded typed question only; never logged or persisted.
    question: str = Field(min_length=1, max_length=MAX_QUESTION_CHARS)
    packId: str = Field(min_length=1, max_length=80)
    version: int = Field(ge=1)


class ChapterJobCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    docId: str = Field(min_length=1, max_length=64)
    titleHi: str = Field(min_length=1, max_length=160)
    titleEn: str = Field(min_length=1, max_length=160)
    totalPages: int = Field(ge=1, le=200)
    educatorExpectedElements: int = Field(default=0, ge=0, le=200)


class ChapterDiscoverRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pageNumber: int = Field(ge=1, le=200)
    extractedText: str = Field(default="", max_length=10_000)


class ChapterRegionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    regionId: str | None = Field(default=None, max_length=64)
    pageNumber: int = Field(ge=1, le=200)
    kind: str = Field(min_length=1, max_length=24)
    titleHi: str = Field(min_length=1, max_length=160)
    box: list[float] = Field(min_length=4, max_length=4)
    readingOrder: int = Field(ge=1, le=200)
    extractedHint: str = Field(default="", max_length=400)
    payload: dict | None = None


class ChapterApproveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    payload: dict


class ChapterLedgerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    educatorExpectedElements: int = Field(ge=0, le=200)
    reviewMinutes: float = Field(ge=0, le=10_000)
    missingNotes: list[str] = Field(default_factory=list, max_length=50)


class ChapterPublishRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    overviewHi: str = Field(min_length=1, max_length=1200)
    approvalConfirmed: bool = False
    actorRole: str = "teacher_reviewer"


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


def _serialize_pack_bytes(pack: LessonPack) -> bytes:
    """Serialize canonically so manifest SHA-256 and /versions/{v} bytes always match identically."""
    return pack.model_dump_json().encode("utf-8")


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


def _map_speech_error(exc: SpeechError) -> HTTPException:
    if isinstance(exc, SpeechAuthError):
        return HTTPException(status_code=401, detail=str(exc))
    if isinstance(exc, SpeechQuotaError):
        return HTTPException(status_code=402, detail=str(exc))
    if isinstance(exc, SpeechNetworkError):
        return HTTPException(status_code=503, detail=str(exc))
    if isinstance(exc, (SpeechConfigError, SpeechValidationError)):
        return HTTPException(status_code=422, detail=str(exc))
    return HTTPException(status_code=502, detail=str(exc))


def _build_studio_router(
    expected_token: str,
    runtime_dir: Path,
    db_path: Path,
    draft_generator: Callable[..., StudioDraftRecord],
    prompt_version: str,
    model_digest_lookup: Callable[[str], tuple[str | None, str]],
    ocr_runner: Callable[[Path, int], OCRPageResult],
    tts_synthesizer: Callable[..., dict],
    practice_generator: Callable[..., PracticeDraftRecord],
) -> APIRouter:
    # Native FastAPI max_body_size rejects oversized uploads before multipart buffering.
    router = APIRouter(prefix="/api/studio", max_body_size=MAX_REQUEST_BYTES)
    inference_semaphore = asyncio.Semaphore(1)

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

    @router.post(
        "/documents/{doc_id}/ocr",
        dependencies=[Depends(require_studio_bearer)],
        response_model=OCRPageResult,
    )
    def post_pdf_ocr(doc_id: str, body: OCRRequest) -> OCRPageResult:
        # Validate document ID and page bounds against private metadata before running optional OCR.
        try:
            meta = load_document_meta(doc_id, runtime_dir=runtime_dir)
            if body.pageNumber < 1 or body.pageNumber > int(meta["pageCount"]):
                raise PDFPageOutOfRangeError(
                    f"Page {body.pageNumber} is outside 1..{meta['pageCount']}."
                )
        except PDFError as exc:
            raise _map_pdf_error(exc) from exc
        pdf_path = runtime_dir / f"{doc_id}.pdf"
        return ocr_runner(pdf_path, body.pageNumber)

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

        await asyncio.to_thread(prune_orphaned_draft_cache, runtime_dir, db_path)
        crop_bytes = base64.b64decode(crop_result["imageBase64"])
        image_digest = hashlib.sha256(crop_bytes).hexdigest()
        model_tag = os.environ.get("OLLAMA_MODEL", DEFAULT_MODEL_TAG)
        timeout_seconds = float(
            os.environ.get("OLLAMA_TIMEOUT_SECONDS", DEFAULT_TIMEOUT_SECONDS)
        )
        normalized_context = normalize_context_text(body.nearbyContext, MAX_CONTEXT_CHARS)
        safe_edition = body.edition.strip() or "local-upload"
        safe_language = body.language.strip().lower() or DEFAULT_DRAFT_LANGUAGE
        model_digest, digest_source = await asyncio.to_thread(model_digest_lookup, model_tag)

        cache_key = build_draft_cache_key(
            image_digest=image_digest,
            normalized_context=normalized_context,
            edition=safe_edition,
            source_page=body.pageNumber,
            crop_box=body.box,
            language=safe_language,
            model_tag=model_tag,
            model_digest=model_digest,
            prompt_version=prompt_version,
            schema_version=STUDIO_SCHEMA_VERSION,
        )

        if not body.bypassCache:
            cached = await asyncio.to_thread(get_cached_draft, cache_key, runtime_dir, db_path)
            if cached is not None:
                return {
                    **cached,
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
                        nearby_context=normalized_context,
                        edition=safe_edition,
                        model_tag=model_tag,
                        timeout_seconds=timeout_seconds,
                        cache_bypassed=body.bypassCache,
                        language=safe_language,
                        prompt_version=prompt_version,
                        schema_version=STUDIO_SCHEMA_VERSION,
                        model_digest=model_digest,
                        model_digest_source=digest_source,
                        crop_box=body.box,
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

        record_dict = record.model_dump()
        record_dict["cacheKey"] = cache_key
        record_dict["cacheHit"] = False
        cache_count = await asyncio.to_thread(
            put_cached_draft,
            cache_key,
            record_dict,
            crop_bytes,
            normalized_context,
            runtime_dir,
            db_path,
        )
        record_dict["cacheEntryCount"] = cache_count

        return {
            **record_dict,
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
        cleanup_counts = delete_cached_drafts_for_document(
            doc_id, runtime_dir=runtime_dir, db_path=db_path
        )
        return {"deleted": True, "docId": doc_id, **cleanup_counts}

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

    @router.get("/reviews/{draft_id}/evidence", dependencies=[Depends(require_studio_bearer)])
    def get_review_evidence(
        draft_id: str,
        ocrInr: float | None = None,
        generationInr: float | None = None,
        speechInr: float | None = None,
        computeInr: float | None = None,
        reuseCount: int | None = None,
    ) -> dict:
        try:
            return build_teacher_evidence_report(
                draft_id=draft_id,
                ocr_inr=ocrInr,
                generation_inr=generationInr,
                speech_inr=speechInr,
                compute_inr=computeInr,
                reuse_count=reuseCount,
                db_path=db_path,
            )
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

    @router.post("/packs/{pack_id}/clone-draft", dependencies=[Depends(require_studio_bearer)])
    def post_clone_pack_draft(pack_id: str, body: ClonePackDraftRequest) -> dict:
        try:
            return clone_published_pack_to_draft(
                pack_id=pack_id,
                source_version=body.sourceVersion,
                actor_role=body.actorRole,
                runtime_dir=runtime_dir,
                db_path=db_path,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @router.get("/chapters", dependencies=[Depends(require_studio_bearer)])
    def get_chapters() -> list[dict]:
        return list_chapter_jobs(db_path=db_path)

    @router.post("/chapters", dependencies=[Depends(require_studio_bearer)])
    def post_create_chapter(body: ChapterJobCreateRequest) -> dict:
        return create_chapter_job(
            doc_id=body.docId,
            title_hi=body.titleHi,
            title_en=body.titleEn,
            total_pages=body.totalPages,
            educator_expected_elements=body.educatorExpectedElements,
            db_path=db_path,
        )

    @router.get("/chapters/{job_id}", dependencies=[Depends(require_studio_bearer)])
    def get_chapter_detail(job_id: str) -> dict:
        try:
            return get_chapter_job(job_id, db_path=db_path)
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @router.post("/chapters/{job_id}/discover", dependencies=[Depends(require_studio_bearer)])
    def post_chapter_discover(job_id: str, body: ChapterDiscoverRequest) -> dict:
        try:
            job = record_chapter_page_examined(job_id, body.pageNumber, db_path=db_path)
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        candidates = discover_chapter_candidates(body.extractedText, body.pageNumber)
        return {"candidates": candidates, "job": job}

    @router.post("/chapters/{job_id}/regions", dependencies=[Depends(require_studio_bearer)])
    def post_chapter_region(job_id: str, body: ChapterRegionRequest) -> dict:
        try:
            return upsert_chapter_region(
                job_id=job_id,
                page_number=body.pageNumber,
                kind=body.kind,
                title_hi=body.titleHi,
                box=body.box,
                reading_order=body.readingOrder,
                extracted_hint=body.extractedHint,
                region_id=body.regionId,
                payload=body.payload,
                db_path=db_path,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.post("/chapters/{job_id}/process-next", dependencies=[Depends(require_studio_bearer)])
    async def post_chapter_process_next(job_id: str) -> dict:
        # Enforce at most one heavy sequential job at a time via the shared inference semaphore.
        async with inference_semaphore:
            try:
                return await asyncio.to_thread(
                    process_next_chapter_item, job_id=job_id, db_path=db_path
                )
            except StoreError as exc:
                raise _map_store_error(exc) from exc

    @router.post(
        "/chapters/{job_id}/regions/{region_id}/retry",
        dependencies=[Depends(require_studio_bearer)],
    )
    def post_chapter_retry(job_id: str, region_id: str) -> dict:
        try:
            return retry_chapter_item(job_id, region_id, db_path=db_path)
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @router.post(
        "/chapters/{job_id}/regions/{region_id}/approve",
        dependencies=[Depends(require_studio_bearer)],
    )
    def post_chapter_approve(job_id: str, region_id: str, body: ChapterApproveRequest) -> dict:
        try:
            return approve_chapter_item(job_id, region_id, body.payload, db_path=db_path)
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        except Exception as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.put("/chapters/{job_id}/ledger", dependencies=[Depends(require_studio_bearer)])
    def put_chapter_ledger(job_id: str, body: ChapterLedgerRequest) -> dict:
        try:
            return update_chapter_ledger(
                job_id=job_id,
                educator_expected_elements=body.educatorExpectedElements,
                review_minutes=body.reviewMinutes,
                missing_notes=body.missingNotes,
                db_path=db_path,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @router.post("/chapters/{job_id}/publish", dependencies=[Depends(require_studio_bearer)])
    def post_chapter_publish(job_id: str, body: ChapterPublishRequest) -> dict:
        try:
            return publish_chapter_pack(
                job_id=job_id,
                overview_hi=body.overviewHi,
                approval_confirmed=body.approvalConfirmed,
                actor_role=body.actorRole,
                db_path=db_path,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        except Exception as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.post(
        "/reviews/{draft_id}/practice/draft",
        dependencies=[Depends(require_studio_bearer)],
    )
    async def post_practice_draft(draft_id: str, body: PracticeDraftRequest) -> dict:
        try:
            review = get_review(draft_id, db_path=db_path)
        except StoreError as exc:
            raise _map_store_error(exc) from exc

        content = review["content"]
        source = review["source"]
        base_refs = list(source.get("allowedEvidenceRefs") or [])
        part_ids = [str(p.get("id")) for p in (content.get("parts") or []) if p.get("id")]
        conn_ids = [str(c.get("id")) for c in (content.get("connections") or []) if c.get("id")]
        allowed_refs = list(dict.fromkeys([*base_refs, *part_ids, *conn_ids]))
        if not allowed_refs:
            raise HTTPException(
                status_code=422,
                detail="No reviewed evidence IDs exist on this draft yet.",
            )

        reviewed_evidence = {
            "overviewHi": content.get("overviewHi", ""),
            "parts": content.get("parts", []),
            "connections": content.get("connections", []),
            **({"graph": content["graph"]} if content.get("graph") else {}),
            **({"equation": content["equation"]} if content.get("equation") else {}),
        }
        model_tag = (
            body.modelTag.strip()
            if body.modelTag and body.modelTag.strip()
            else os.environ.get("OLLAMA_MODEL", DEFAULT_MODEL_TAG)
        )
        timeout_val = float(os.environ.get("OLLAMA_TIMEOUT_SECONDS", DEFAULT_TIMEOUT_SECONDS))

        async with inference_semaphore:
            try:
                record = await asyncio.to_thread(
                    practice_generator,
                    reviewed_evidence=reviewed_evidence,
                    allowed_evidence_refs=allowed_refs,
                    model_tag=model_tag,
                    timeout_seconds=timeout_val,
                )
            except LocalAIError as exc:
                raise _map_ai_error(exc) from exc
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
        return record.model_dump()

    @router.post(
        "/reviews/{draft_id}/practice/import",
        dependencies=[Depends(require_studio_bearer)],
    )
    def post_practice_import(draft_id: str, body: PracticeImportRequest) -> dict:
        try:
            review = get_review(draft_id, db_path=db_path)
        except StoreError as exc:
            raise _map_store_error(exc) from exc

        content = dict(review["content"])
        base_refs = list(review["source"].get("allowedEvidenceRefs") or [])
        part_ids = [str(p.get("id")) for p in (content.get("parts") or []) if p.get("id")]
        conn_ids = [str(c.get("id")) for c in (content.get("connections") or []) if c.get("id")]
        allowed_refs = list(dict.fromkeys([*base_refs, *part_ids, *conn_ids]))

        issues = check_practice_items(body.questions, allowed_evidence_refs=allowed_refs)
        if issues:
            raise HTTPException(
                status_code=422,
                detail="; ".join(item["message"] for item in issues),
            )

        validated_items: list[dict] = []
        for raw_item in body.questions:
            try:
                parsed = PracticeItem.model_validate(raw_item)
            except Exception as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            validated_items.append(parsed.model_dump())

        content["practice"] = validated_items
        try:
            return save_review_revision(
                draft_id=draft_id,
                expected_revision=body.expectedRevision,
                content=content,
                actor_role=body.actorRole,
                summary=body.summary,
                db_path=db_path,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc

    @router.get("/audio/targets/{draft_id}", dependencies=[Depends(require_studio_bearer)])
    def get_audio_targets(draft_id: str) -> dict:
        try:
            review = get_review(draft_id, db_path=db_path)
            clips = list_audio_clips_for_draft(draft_id, db_path=db_path)
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        targets = extract_review_audio_targets(
            review["content"], pack_version=f"rev-{review['revision']}"
        )
        dedup_keys = get_existing_audio_dedup_keys(draft_id=draft_id, db_path=db_path)
        dry_run = build_speech_dry_run(targets, dedup_keys)
        return {
            "draftId": draft_id,
            "sarvamKeyConfigured": bool(os.environ.get("SARVAM_API_KEY", "").strip()),
            "targets": targets,
            "stagedClips": clips,
            "dryRun": dry_run,
        }

    @router.post("/audio/dry-run", dependencies=[Depends(require_studio_bearer)])
    def post_audio_dry_run(body: AudioDryRunRequest) -> dict:
        try:
            review = get_review(body.draftId, db_path=db_path)
            targets = extract_review_audio_targets(
                review["content"], pack_version=f"rev-{review['revision']}"
            )
            dedup_keys = get_existing_audio_dedup_keys(draft_id=body.draftId, db_path=db_path)
            return build_speech_dry_run(
                targets,
                dedup_keys,
                model=body.model,
                speaker=body.speaker,
                language_code=body.languageCode,
                codec=body.codec,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        except SpeechError as exc:
            raise _map_speech_error(exc) from exc

    @router.post("/audio/import", dependencies=[Depends(require_studio_bearer)])
    async def post_audio_import(
        draftId: str = Form(...),
        clipId: str = Form(...),
        actorRole: str = Form("content_author"),
        note: str = Form(""),
        file: UploadFile = File(...),
    ) -> dict:
        try:
            review = get_review(draftId, db_path=db_path)
            targets = extract_review_audio_targets(
                review["content"], pack_version=f"rev-{review['revision']}"
            )
            target = next((t for t in targets if t["clipId"] == clipId), None)
            if target is None:
                raise HTTPException(
                    status_code=404,
                    detail=f"Unknown clipId '{clipId}' for draft '{draftId}'.",
                )
            audio_bytes = await file.read()
            await file.close()
            mime_type = file.content_type or "audio/wav"
            dedup_key = f"human:{target['textHash']}:{hashlib.sha256(audio_bytes).hexdigest()[:16]}"
            return stage_audio_clip(
                draft_id=draftId,
                clip_id=clipId,
                section=target["section"],
                essential=bool(target["essential"]),
                spoken_text=target["text"],
                dedup_key=dedup_key,
                audio_bytes=audio_bytes,
                mime_type=mime_type,
                source_type="human_recording",
                provider="none",
                paid_chars=0,
                actor_role=actorRole,
                note=note,
                runtime_dir=runtime_dir,
                db_path=db_path,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        except (SpeechError, ValueError) as exc:
            if isinstance(exc, SpeechError):
                raise _map_speech_error(exc) from exc
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.post("/audio/synthesize", dependencies=[Depends(require_studio_bearer)])
    def post_audio_synthesize(body: AudioSynthesizeRequest) -> dict:
        try:
            review = get_review(body.draftId, db_path=db_path)
            targets = extract_review_audio_targets(
                review["content"], pack_version=f"rev-{review['revision']}"
            )
            target = next((t for t in targets if t["clipId"] == body.clipId), None)
            if target is None:
                raise HTTPException(
                    status_code=404,
                    detail=f"Unknown clipId '{body.clipId}' for draft '{body.draftId}'.",
                )
            dry = build_speech_dry_run(
                [target],
                set(),
                model=body.model,
                speaker=body.speaker,
                language_code=body.languageCode,
                codec=body.codec,
            )
            dedup_key = dry["items"][0]["dedupKey"]
            existing = find_audio_clip_by_dedup_key(dedup_key, db_path=db_path)
            if existing is not None:
                return {"reusedFromCache": True, "paidChars": 0, "clip": existing}

            synth = tts_synthesizer(
                text=target["text"],
                model=body.model,
                speaker=body.speaker,
                language_code=body.languageCode,
                codec=body.codec,
                confirm_billable=body.confirmBillable,
            )
            staged = stage_audio_clip(
                draft_id=body.draftId,
                clip_id=body.clipId,
                section=target["section"],
                essential=bool(target["essential"]),
                spoken_text=target["text"],
                dedup_key=dedup_key,
                audio_bytes=synth["audioBytes"],
                mime_type=synth["mediaType"],
                source_type="sarvam_bulbul",
                provider="sarvam",
                model=synth["model"],
                speaker=synth["speaker"],
                language=synth["languageCode"],
                paid_chars=synth["paidChars"],
                provider_request_id=synth.get("providerRequestId"),
                actor_role=body.actorRole,
                note="Synthesized via optional Sarvam Bulbul; pending human pronunciation QA.",
                runtime_dir=runtime_dir,
                db_path=db_path,
            )
            return {
                "reusedFromCache": False,
                "paidChars": synth["paidChars"],
                "clip": staged,
            }
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        except SpeechError as exc:
            raise _map_speech_error(exc) from exc

    @router.post(
        "/audio/clips/{clip_record_id}/review",
        dependencies=[Depends(require_studio_bearer)],
    )
    def post_review_audio_clip(clip_record_id: str, body: AudioClipReviewRequest) -> dict:
        try:
            return review_staged_audio_clip(
                clip_record_id=clip_record_id,
                decision=body.decision,
                permitted=body.permitted,
                actor_role=body.actorRole,
                note=body.note,
                db_path=db_path,
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.get(
        "/audio/clips/{clip_record_id}/preview",
        dependencies=[Depends(require_studio_bearer)],
    )
    def get_audio_clip_preview(clip_record_id: str) -> Response:
        try:
            data, media_type = get_staged_audio_bytes(
                clip_record_id, runtime_dir=runtime_dir, db_path=db_path
            )
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        return Response(
            content=data,
            media_type=media_type,
            headers={"X-Content-Type-Options": "nosniff"},
        )

    return router


def create_app(
    fixture_paths: list[Path] | None = None,
    studio_enabled: str | None = None,
    studio_token: str | None = None,
    runtime_dir: Path | None = None,
    db_path: Path | None = None,
    draft_generator: Callable[..., StudioDraftRecord] | None = None,
    prompt_version: str | None = None,
    model_digest_lookup: Callable[[str], tuple[str | None, str]] | None = None,
    ocr_runner: Callable[[Path, int], OCRPageResult] | None = None,
    tts_synthesizer: Callable[..., dict] | None = None,
    practice_generator: Callable[..., PracticeDraftRecord] | None = None,
    tutor_synthesizer: Callable[..., TutorModelOutput] | None = None,
    dist_dir: Path | None = None,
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

    @application.get("/api/packs/{pack_id}/versions/{version}")
    def get_pack_version(pack_id: str, version: int) -> Response:
        pack = packs.get(pack_id)
        if pack is not None:
            if version == 1:
                return Response(
                    content=_serialize_pack_bytes(pack.model_copy(update={"isOriginalDemo": True})),
                    media_type="application/json",
                )
            raise HTTPException(
                status_code=404,
                detail=f"Version {version} not found for lesson pack '{pack_id}'.",
            )
        try:
            resolved = get_published_pack(pack_id, version=version, db_path=target_db)
        except StoreError as exc:
            raise _map_store_error(exc) from exc
        return Response(content=_serialize_pack_bytes(resolved), media_type="application/json")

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

    @application.get(
        "/api/packs/{pack_id}/versions/{version}/manifest",
        response_model=OfflinePackManifest,
    )
    def get_pack_manifest(pack_id: str, version: int) -> OfflinePackManifest:
        demo_pack = packs.get(pack_id)
        if demo_pack is not None:
            if version != 1:
                raise HTTPException(
                    status_code=404,
                    detail=f"Version {version} not found for lesson pack '{pack_id}'.",
                )
            public_pack = demo_pack.model_copy(update={"isOriginalDemo": True})
            pack_bytes = _serialize_pack_bytes(public_pack)
            return OfflinePackManifest(
                packId=public_pack.id,
                version=1,
                versionTag=public_pack.version,
                schemaVersion=public_pack.schemaVersion,
                provenance=public_pack.provenance,
                packPath=f"/api/packs/{public_pack.id}/versions/1",
                packByteLength=len(pack_bytes),
                packSha256=hashlib.sha256(pack_bytes).hexdigest(),
                hasFullAudio=False,
                missingEssentialClipIds=["overview"],
                assets=[],
                totalBytes=len(pack_bytes),
            )
        try:
            public_pack = get_published_pack(pack_id, version=version, db_path=target_db)
        except StoreError as exc:
            raise _map_store_error(exc) from exc

        pack_bytes = _serialize_pack_bytes(public_pack)
        manifest_assets: list[OfflineManifestAsset] = []
        total_bytes = len(pack_bytes)
        for asset in public_pack.assets or []:
            asset_id = asset.path.rsplit("/", 1)[-1]
            data, media_type = get_published_asset_bytes(
                pack_id=pack_id,
                version=version,
                asset_id=asset_id,
                runtime_dir=target_runtime,
                db_path=target_db,
            )
            total_bytes += len(data)
            manifest_assets.append(
                OfflineManifestAsset(
                    id=asset.id,
                    kind=asset.kind,
                    path=asset.path,
                    mediaType=asset.mediaType or media_type,
                    byteLength=len(data),
                    sha256=hashlib.sha256(data).hexdigest(),
                    clipId=asset.clipId,
                )
            )
        cov = public_pack.audioCoverage or {}
        missing_clips = list(cov.get("missingEssentialClipIds") or [])
        has_full = bool(cov.get("completeOfflineNarration")) and not missing_clips
        return OfflinePackManifest(
            packId=public_pack.id,
            version=version,
            versionTag=public_pack.version,
            schemaVersion=public_pack.schemaVersion,
            provenance=public_pack.provenance,
            packPath=f"/api/packs/{pack_id}/versions/{version}",
            packByteLength=len(pack_bytes),
            packSha256=hashlib.sha256(pack_bytes).hexdigest(),
            hasFullAudio=has_full,
            missingEssentialClipIds=missing_clips,
            assets=manifest_assets,
            totalBytes=total_bytes,
        )

    @application.post("/api/tutor", response_model=TutorResponse)
    async def post_tutor_question(body: TutorRequest, request: Request) -> TutorResponse:
        client_key = request.client.host if request.client else "unknown"
        try:
            check_tutor_rate_limit(client_key)
        except RateLimitExceededError as exc:
            raise HTTPException(status_code=429, detail=str(exc)) from exc

        # Resolve strictly the requested pack ID and immutable version (404 on unknown).
        demo_pack = packs.get(body.packId)
        if demo_pack is not None:
            if body.version != 1:
                raise HTTPException(
                    status_code=404,
                    detail=f"Version {body.version} not found for lesson pack '{body.packId}'.",
                )
            resolved_pack = demo_pack
        else:
            try:
                resolved_pack = get_published_pack(
                    body.packId, version=body.version, db_path=target_db
                )
            except StoreError as exc:
                raise _map_store_error(exc) from exc

        model_tag = os.environ.get("OLLAMA_MODEL", DEFAULT_MODEL_TAG)
        timeout_val = min(
            float(os.environ.get("TUTOR_TIMEOUT_SECONDS", DEFAULT_TUTOR_TIMEOUT_SECONDS)),
            30.0,
        )
        try:
            return await asyncio.to_thread(
                answer_tutor_question,
                question=body.question,
                pack=resolved_pack,
                model_tag=model_tag,
                timeout_seconds=timeout_val,
                synthesizer=tutor_synthesizer,
            )
        except LocalAIError as exc:
            raise _map_ai_error(exc) from exc

    # Authoring routes stay completely disabled unless explicitly opted in with a strong token.
    enabled_val = os.environ.get("STUDIO_ENABLED") if studio_enabled is None else studio_enabled
    token_val = os.environ.get("STUDIO_TOKEN") if studio_token is None else studio_token
    if _is_studio_configured(enabled_val, token_val):
        generator = generate_studio_draft if draft_generator is None else draft_generator
        active_prompt_ver = (
            os.environ.get("STUDIO_PROMPT_VERSION", STUDIO_PROMPT_VERSION)
            if prompt_version is None
            else prompt_version
        )
        # Skip loopback /api/tags calls when a unit test supplies a stubbed draft_generator.
        digest_fn = (
            model_digest_lookup
            if model_digest_lookup is not None
            else (
                lookup_ollama_model_digest
                if draft_generator is None
                else (lambda _tag: (None, "tag_only"))
            )
        )
        active_ocr_runner = (
            ocr_runner
            if ocr_runner is not None
            else (lambda pdf_path, page_num: run_marker_ocr_for_page(pdf_path, page_num))
        )
        active_tts = synthesize_with_sarvam if tts_synthesizer is None else tts_synthesizer
        active_practice_gen = (
            generate_practice_draft if practice_generator is None else practice_generator
        )
        application.include_router(
            _build_studio_router(
                token_val.strip(),
                target_runtime,
                target_db,
                generator,
                active_prompt_ver,
                digest_fn,
                active_ocr_runner,
                active_tts,
                active_practice_gen,
            )
        )

    # Serve built frontend/dist AFTER all /api routes so API paths never get SPA fallback.
    active_dist = (DEFAULT_DIST_DIR if dist_dir is None else dist_dir).resolve()
    if active_dist.is_dir() and (active_dist / "index.html").is_file():
        @application.api_route(
            "/{requested_path:path}",
            methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            include_in_schema=False,
        )
        def serve_built_frontend(requested_path: str, request: Request) -> FileResponse:
            clean = requested_path.lstrip("/")
            if clean == "api" or clean.startswith("api/"):
                raise HTTPException(status_code=404, detail="API endpoint not found.")
            if request.method not in ("GET", "HEAD"):
                raise HTTPException(status_code=405, detail="Method not allowed.")
            if not clean:
                return FileResponse(active_dist / "index.html", media_type="text/html")

            candidate = (active_dist / clean).resolve()
            if active_dist not in candidate.parents or not candidate.is_file():
                # Only allow SPA HTML fallback for navigation-like paths without file extensions.
                if "." in Path(clean).name:
                    raise HTTPException(status_code=404, detail="Asset not found.")
                return FileResponse(active_dist / "index.html", media_type="text/html")

            headers: dict[str, str] = {"X-Content-Type-Options": "nosniff"}
            if clean == "sw.js":
                headers["Cache-Control"] = "no-cache"
                return FileResponse(candidate, media_type="application/javascript", headers=headers)
            if clean == "manifest.webmanifest":
                return FileResponse(candidate, media_type="application/manifest+json", headers=headers)
            return FileResponse(candidate, headers=headers)

    return application


app = create_app()
