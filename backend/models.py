"""Pydantic v2 data models and validation rules for versioned SparshSTEM lesson packs."""

from __future__ import annotations

import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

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

# Small tolerance avoids rejecting valid unit coordinates due to IEEE-754 rounding.
BOX_FLOAT_TOLERANCE = 1e-9


class DiagramPart(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    kind: PartKind
    nameHi: str = Field(min_length=1)
    nameEn: str = Field(min_length=1)
    explanationHi: str = Field(min_length=1)
    # Top-left normalized coordinates: [x, y, width, height], each in [0, 1].
    box: tuple[float, float, float, float]

    @field_validator("box")
    @classmethod
    def validate_normalized_box(
        cls, value: tuple[float, float, float, float]
    ) -> tuple[float, float, float, float]:
        x, y, width, height = value
        if not all(math.isfinite(coord) for coord in value):
            raise ValueError("Box coordinates must be finite numbers.")
        if x < 0.0 or y < 0.0 or x > 1.0 or y > 1.0:
            raise ValueError("Box origin [x, y] must stay within [0, 1].")
        if width <= 0.0 or height <= 0.0:
            raise ValueError("Box width and height must be greater than 0.")
        if x + width > 1.0 + BOX_FLOAT_TOLERANCE or y + height > 1.0 + BOX_FLOAT_TOLERANCE:
            raise ValueError("Box must stay inside the normalized [0, 1] canvas.")
        return value


class DiagramLink(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    fromId: str = Field(min_length=1)
    toId: str = Field(min_length=1)
    labelHi: str = Field(min_length=1)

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

    @model_validator(mode="after")
    def validate_graph_and_traversal(self) -> Diagram:
        part_ids = _ensure_unique_ids([part.id for part in self.parts], "part")
        _ensure_unique_ids([link.id for link in self.links], "link")

        undirected_edges: set[frozenset[str]] = set()
        for link in self.links:
            if link.fromId not in part_ids or link.toId not in part_ids:
                raise ValueError(
                    f"Link '{link.id}' references unknown part ID "
                    f"('{link.fromId}', '{link.toId}')."
                )
            edge = frozenset((link.fromId, link.toId))
            if edge in undirected_edges:
                raise ValueError(
                    f"Duplicate undirected link between '{link.fromId}' and '{link.toId}'."
                )
            undirected_edges.add(edge)

        traversal_ids = _ensure_unique_ids(self.traversal, "traversal")
        unknown_in_traversal = traversal_ids - part_ids
        if unknown_in_traversal:
            raise ValueError(
                f"Traversal references unknown part IDs: {sorted(unknown_in_traversal)}."
            )
        missing_in_traversal = part_ids - traversal_ids
        if missing_in_traversal:
            raise ValueError(
                f"Traversal must visit every part; missing: {sorted(missing_in_traversal)}."
            )

        # Every step in the guided order must follow an actual undirected connection.
        for current_id, next_id in zip(self.traversal, self.traversal[1:]):
            if frozenset((current_id, next_id)) not in undirected_edges:
                raise ValueError(
                    f"Traversal step '{current_id}' -> '{next_id}' has no matching link."
                )

        return self


class GraphSection(BaseModel):
    model_config = STRICT_CONFIG

    titleHi: str = Field(min_length=1)
    xLabelHi: str = Field(min_length=1)
    yLabelHi: str = Field(min_length=1)
    points: list[tuple[float, float]] = Field(min_length=1)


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


def _ensure_unique_ids(ids: list[str], label: str) -> set[str]:
    seen: set[str] = set()
    for item_id in ids:
        if item_id in seen:
            raise ValueError(f"Duplicate {label} ID '{item_id}'.")
        seen.add(item_id)
    return seen
