"""FastAPI entry point serving validated SparshSTEM lesson packs from local JSON."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import FastAPI, HTTPException

from models import HealthResponse, LessonPack, PackSummary

# Resolve relative to this module so starting uvicorn from another folder still works.
SAMPLE_PACK_PATH = Path(__file__).resolve().parent / "sample.json"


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


def create_app(fixture_paths: list[Path] | None = None) -> FastAPI:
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

    return application


app = create_app()
