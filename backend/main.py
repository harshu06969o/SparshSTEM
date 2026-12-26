"""FastAPI entry point serving validated lesson packs and optional local studio routes."""

from __future__ import annotations

import hmac
import json
import os
import secrets
from pathlib import Path

from fastapi import APIRouter, Depends, FastAPI, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, ConfigDict

from models import HealthResponse, LessonPack, PackSummary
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

# Resolve relative to this module so starting uvicorn from another folder still works.
SAMPLE_PACK_PATH = Path(__file__).resolve().parent / "sample.json"
MIN_STUDIO_TOKEN_LENGTH = 24
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "testclient"})


class CropRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pageNumber: int
    box: list[float]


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


def _build_studio_router(expected_token: str, runtime_dir: Path) -> APIRouter:
    # Native FastAPI max_body_size rejects oversized uploads before multipart buffering.
    router = APIRouter(prefix="/api/studio", max_body_size=MAX_REQUEST_BYTES)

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
            return save_validated_pdf(temp_path, total_bytes, runtime_dir=runtime_dir)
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
        return {"deleted": True, "docId": doc_id}

    return router


def create_app(
    fixture_paths: list[Path] | None = None,
    studio_enabled: str | None = None,
    studio_token: str | None = None,
    runtime_dir: Path | None = None,
) -> FastAPI:
    paths = [SAMPLE_PACK_PATH] if fixture_paths is None else fixture_paths
    # Fail fast during startup if a fixture has bad boxes, broken links, or bad traversal.
    packs = load_lesson_packs(paths)

    application = FastAPI(
        title="SparshSTEM API",
        version="0.1.0",
        description="Local API serving validated Hindi STEM lesson packs.",
    )

    @application.get("/api/health", response_model=HealthResponse)
    def get_health() -> HealthResponse:
        return HealthResponse(status="ok", packCount=len(packs))

    @application.get("/api/packs", response_model=list[PackSummary])
    def list_packs() -> list[PackSummary]:
        return [summarize_pack(pack) for pack in packs.values()]

    @application.get("/api/packs/{pack_id}", response_model=LessonPack)
    def get_pack(pack_id: str) -> LessonPack:
        pack = packs.get(pack_id)
        if pack is None:
            raise HTTPException(
                status_code=404,
                detail=f"Lesson pack '{pack_id}' not found.",
            )
        return pack

    # Authoring routes stay completely disabled unless explicitly opted in with a strong token.
    enabled_val = os.environ.get("STUDIO_ENABLED") if studio_enabled is None else studio_enabled
    token_val = os.environ.get("STUDIO_TOKEN") if studio_token is None else studio_token
    if _is_studio_configured(enabled_val, token_val):
        target_runtime = RUNTIME_DIR if runtime_dir is None else runtime_dir
        application.include_router(_build_studio_router(token_val.strip(), target_runtime))

    return application


app = create_app()
