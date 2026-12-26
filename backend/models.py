"""Pydantic v2 data models and validation rules for versioned SparshSTEM lesson packs."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from checks import (
    check_graph_and_traversal,
    is_finite_number,
    is_stable_id,
    validate_normalized_box,
)

# Reject unexpected keys so typos in lesson pack JSON fail loudly during validation.
STRICT_CONFIG = ConfigDict(extra="forbid")

ProvenanceLabel = Literal[
    "original_demo",
    "live_ai_draft",
    "previously_generated_draft",
    "reviewed_pack",
    "simulated_test_data",
]

PartKind = Literal[
    "cell",
    "switch",
    "bulb",
    "ammeter",
    "wire",
    "resistor",
    "voltmeter",
    "other",
]


LayoutMode = Literal[
    "simple_series_loop",
    "authorised_raster",
    "accessible_list_only",
]


class DiagramPart(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    kind: PartKind
    nameHi: str = Field(min_length=1)
    nameEn: str = Field(min_length=1)
    explanationHi: str = Field(min_length=1)
    # Top-left normalized coordinates: [x, y, width, height], each in [0, 1].
    box: tuple[float, float, float, float]
    # Optional overlap tie-breaker for spatial mode (higher value wins).
    priority: int | None = Field(default=None, ge=0, le=100)

    @field_validator("id")
    @classmethod
    def validate_part_id(cls, value: str) -> str:
        if not is_stable_id(value):
            raise ValueError(f"Part ID '{value}' must be a language-independent ASCII ID.")
        return value

    @field_validator("box")
    @classmethod
    def validate_box(
        cls, value: tuple[float, float, float, float]
    ) -> tuple[float, float, float, float]:
        return validate_normalized_box(value)


class DiagramLink(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    fromId: str = Field(min_length=1)
    toId: str = Field(min_length=1)
    labelHi: str = Field(min_length=1)
    # Optional reviewed normalized [x, y] polyline points for precise wire following.
    polyline: list[tuple[float, float]] | None = None
    pathApproved: bool = False

    @field_validator("id", "fromId", "toId")
    @classmethod
    def validate_link_ids(cls, value: str) -> str:
        if not is_stable_id(value):
            raise ValueError(f"Link reference '{value}' must be a language-independent ASCII ID.")
        return value

    @field_validator("polyline")
    @classmethod
    def validate_polyline(
        cls, value: list[tuple[float, float]] | None
    ) -> list[tuple[float, float]] | None:
        if value is None:
            return None
        if len(value) < 2:
            raise ValueError("Wire polyline must contain at least 2 points.")
        for x, y in value:
            if not is_finite_number(x) or not is_finite_number(y):
                raise ValueError("Wire polyline points must be finite numbers.")
            if x < 0.0 or x > 1.0 or y < 0.0 or y > 1.0:
                raise ValueError("Wire polyline points must stay within [0, 1].")
        return value

    @model_validator(mode="after")
    def reject_self_loop(self) -> DiagramLink:
        if self.fromId == self.toId:
            raise ValueError(f"Link '{self.id}' cannot connect '{self.fromId}' to itself.")
        if self.pathApproved and (not self.polyline or len(self.polyline) < 2):
            raise ValueError(f"Link '{self.id}' cannot mark pathApproved without >= 2 polyline points.")
        return self


class Diagram(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    titleHi: str = Field(min_length=1)
    altHi: str = Field(min_length=1)
    layoutMode: LayoutMode | None = None
    parts: list[DiagramPart] = Field(min_length=1)
    links: list[DiagramLink]
    traversal: list[str] = Field(min_length=1)

    @field_validator("id")
    @classmethod
    def validate_diagram_id(cls, value: str) -> str:
        if not is_stable_id(value):
            raise ValueError(f"Diagram ID '{value}' must be a language-independent ASCII ID.")
        return value

    @model_validator(mode="after")
    def validate_graph_and_traversal(self) -> Diagram:
        # Unfamiliar branching/partial diagrams keep strict ID/link checks without forcing a chain.
        require_chain = self.layoutMode in (None, "simple_series_loop")
        errors = check_graph_and_traversal(
            [part.id for part in self.parts],
            [(link.id, link.fromId, link.toId) for link in self.links],
            self.traversal,
            require_connected_traversal=require_chain,
        )
        if errors:
            raise ValueError("; ".join(errors))
        return self


SlopeDirection = Literal["increasing", "decreasing", "flat", "mixed", "unknown"]


def detect_graph_slope_direction(points: list[tuple[float, float]]) -> SlopeDirection:
    if len(points) < 2:
        return "unknown"
    deltas = [points[i + 1][1] - points[i][1] for i in range(len(points) - 1)]
    eps = 1e-9
    all_flat = all(abs(d) <= eps for d in deltas)
    if all_flat:
        return "flat"
    if all(d >= -eps for d in deltas) and any(d > eps for d in deltas):
        return "increasing"
    if all(d <= eps for d in deltas) and any(d < -eps for d in deltas):
        return "decreasing"
    return "mixed"


class GraphSection(BaseModel):
    model_config = STRICT_CONFIG

    titleHi: str = Field(min_length=1)
    xLabelHi: str = Field(min_length=1)
    yLabelHi: str = Field(min_length=1)
    xUnitHi: str | None = None
    xUnitEn: str | None = None
    yUnitHi: str | None = None
    yUnitEn: str | None = None
    points: list[tuple[float, float]] = Field(default_factory=list)
    slopeDirection: SlopeDirection | None = None
    isQualitative: bool = False
    provenance: ProvenanceLabel = "original_demo"
    sourceNote: str | None = None
    summaryHi: str | None = None

    @field_validator("points")
    @classmethod
    def validate_finite_points(
        cls, value: list[tuple[float, float]]
    ) -> list[tuple[float, float]]:
        for x, y in value:
            if not is_finite_number(x) or not is_finite_number(y):
                raise ValueError("Graph points must contain only finite numbers.")
        return value

    @model_validator(mode="after")
    def validate_shape_agrees_with_summary(self) -> GraphSection:
        if not self.isQualitative and len(self.points) == 0:
            raise ValueError("Non-qualitative graphs require at least one verified numeric point.")
        if not self.isQualitative and self.slopeDirection is not None and len(self.points) >= 2:
            computed = detect_graph_slope_direction(self.points)
            if self.slopeDirection != computed:
                raise ValueError(
                    f"Declared slopeDirection '{self.slopeDirection}' disagrees with point shape '{computed}'."
                )
        return self


class EquationSection(BaseModel):
    model_config = STRICT_CONFIG

    titleHi: str = Field(min_length=1)
    # Stored as structured text; never inject unvalidated markup directly into the DOM.
    mathml: str = Field(min_length=1)
    spokenHi: str = Field(min_length=1)


class PracticeItem(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    promptHi: str = Field(min_length=1)
    answerHi: str = Field(min_length=1)


class EvidenceItem(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    claimHi: str = Field(min_length=1)
    reference: str = Field(min_length=1)


class AssetItem(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    kind: str = Field(min_length=1)
    path: str = Field(min_length=1)
    altHi: str = Field(min_length=1)
    mediaType: str | None = None
    byteLength: int | None = None
    sha256: str | None = None
    version: str | None = None
    clipId: str | None = None
    sourceType: str | None = None
    textHash: str | None = None


class LessonPack(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    schemaVersion: str = Field(min_length=1)
    version: str = Field(min_length=1)
    titleHi: str = Field(min_length=1)
    titleEn: str = Field(min_length=1)
    source: str = Field(min_length=1)
    provenance: ProvenanceLabel
    overviewHi: str = Field(min_length=1)
    chapter: str | None = None
    sourcePage: int | None = None
    printedPage: str | None = None
    figureRef: str | None = None
    reviewStatus: str | None = None
    isOriginalDemo: bool = False
    diagram: Diagram
    graph: GraphSection | None = None
    equation: EquationSection | None = None
    practice: list[PracticeItem] | None = None
    evidence: list[EvidenceItem] | None = None
    assets: list[AssetItem] | None = None
    audioCoverage: dict[str, Any] | None = None


class PackSummary(BaseModel):
    model_config = STRICT_CONFIG

    id: str
    schemaVersion: str
    version: str
    titleHi: str
    titleEn: str
    source: str
    provenance: ProvenanceLabel
    overviewHi: str
    partCount: int
    latestVersion: int | None = None
    isOriginalDemo: bool = False
    chapter: str | None = None
    sourcePage: int | None = None
    printedPage: str | None = None
    figureRef: str | None = None
    reviewStatus: str | None = None


class PublishedVersionInfo(BaseModel):
    model_config = STRICT_CONFIG

    version: int = Field(ge=1)
    versionTag: str
    schemaVersion: str
    createdAt: str
    provenance: ProvenanceLabel
    isLatest: bool
    partCount: int
    assetCount: int


class HealthResponse(BaseModel):
    model_config = STRICT_CONFIG

    status: Literal["ok"]
    packCount: int
