"""Pydantic v2 data models and validation rules for versioned SparshSTEM lesson packs."""

from __future__ import annotations

from typing import Literal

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


class DiagramPart(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    kind: PartKind
    nameHi: str = Field(min_length=1)
    nameEn: str = Field(min_length=1)
    explanationHi: str = Field(min_length=1)
    # Top-left normalized coordinates: [x, y, width, height], each in [0, 1].
    box: tuple[float, float, float, float]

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

    @field_validator("id", "fromId", "toId")
    @classmethod
    def validate_link_ids(cls, value: str) -> str:
        if not is_stable_id(value):
            raise ValueError(f"Link reference '{value}' must be a language-independent ASCII ID.")
        return value

    @model_validator(mode="after")
    def reject_self_loop(self) -> DiagramLink:
        if self.fromId == self.toId:
            raise ValueError(f"Link '{self.id}' cannot connect '{self.fromId}' to itself.")
        return self


class Diagram(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    titleHi: str = Field(min_length=1)
    altHi: str = Field(min_length=1)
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
        errors = check_graph_and_traversal(
            [part.id for part in self.parts],
            [(link.id, link.fromId, link.toId) for link in self.links],
            self.traversal,
        )
        if errors:
            raise ValueError("; ".join(errors))
        return self


class GraphSection(BaseModel):
    model_config = STRICT_CONFIG

    titleHi: str = Field(min_length=1)
    xLabelHi: str = Field(min_length=1)
    yLabelHi: str = Field(min_length=1)
    points: list[tuple[float, float]] = Field(min_length=1)

    @field_validator("points")
    @classmethod
    def validate_finite_points(
        cls, value: list[tuple[float, float]]
    ) -> list[tuple[float, float]]:
        for x, y in value:
            if not is_finite_number(x) or not is_finite_number(y):
                raise ValueError("Graph points must contain only finite numbers.")
        return value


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
    diagram: Diagram
    graph: GraphSection | None = None
    equation: EquationSection | None = None
    practice: list[PracticeItem] | None = None
    evidence: list[EvidenceItem] | None = None
    assets: list[AssetItem] | None = None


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


class HealthResponse(BaseModel):
    model_config = STRICT_CONFIG

    status: Literal["ok"]
    packCount: int
