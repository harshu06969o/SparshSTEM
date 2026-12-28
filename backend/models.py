"""Pydantic v2 data models and validation rules for versioned SparshSTEM lesson packs."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from checks import (
    check_graph_and_traversal,
    find_malformed_numbers,
    is_finite_number,
    is_stable_id,
    normalize_option_text,
    validate_normalized_box,
    verify_practice_arithmetic,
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


MathNodeType = Literal[
    "equation",
    "binary",
    "fraction",
    "power",
    "subscript",
    "symbol",
    "number",
]

MathOperator = Literal["=", "×", "+", "−"]

MAX_MATH_TREE_DEPTH = 8
MAX_MATH_TREE_NODES = 40
_SAFE_MATH_SYMBOL_RE = re.compile(r"^[A-Za-z][A-Za-z0-9]{0,5}$")
_UNSAFE_MARKUP_RE = re.compile(r"<\s*script\b|\bon[a-z]+\s*=|javascript\s*:", re.IGNORECASE)


class EquationTerm(BaseModel):
    model_config = STRICT_CONFIG

    symbol: str = Field(min_length=1, max_length=12)
    nameHi: str = Field(min_length=1)
    nameEn: str = Field(min_length=1)
    meaningHi: str = Field(min_length=1)
    meaningEn: str = Field(min_length=1)
    unitHi: str = Field(min_length=1)
    unitEn: str = Field(min_length=1)


class MathNode(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1)
    nodeType: MathNodeType
    labelHi: str = Field(min_length=1)
    labelEn: str = Field(min_length=1)
    spokenHi: str = Field(min_length=1)
    unitHi: str | None = None
    unitEn: str | None = None
    meaningHi: str | None = None
    meaningEn: str | None = None
    operator: MathOperator | None = None
    symbol: str | None = None
    value: float | None = None
    left: MathNode | None = None
    right: MathNode | None = None
    numerator: MathNode | None = None
    denominator: MathNode | None = None
    base: MathNode | None = None
    exponent: MathNode | None = None
    subscript: MathNode | None = None

    @field_validator("id")
    @classmethod
    def validate_node_id(cls, value: str) -> str:
        if not is_stable_id(value):
            raise ValueError(f"Math node ID '{value}' must be a language-independent ASCII ID.")
        return value

    @field_validator("value")
    @classmethod
    def validate_finite_value(cls, value: float | None) -> float | None:
        if value is not None and not is_finite_number(value):
            raise ValueError("Math number node value must be finite.")
        return value

    @model_validator(mode="after")
    def validate_allowlisted_shape(self) -> MathNode:
        all_fields = {
            "operator": self.operator,
            "symbol": self.symbol,
            "value": self.value,
            "left": self.left,
            "right": self.right,
            "numerator": self.numerator,
            "denominator": self.denominator,
            "base": self.base,
            "exponent": self.exponent,
            "subscript": self.subscript,
        }
        required_by_type: dict[str, set[str]] = {
            "equation": {"operator", "left", "right"},
            "binary": {"operator", "left", "right"},
            "fraction": {"numerator", "denominator"},
            "power": {"base", "exponent"},
            "subscript": {"base", "subscript"},
            "symbol": {"symbol"},
            "number": {"value"},
        }
        required = required_by_type[self.nodeType]
        for key, val in all_fields.items():
            if key in required and val is None:
                raise ValueError(f"Math node '{self.id}' ({self.nodeType}) requires '{key}'.")
            if key not in required and val is not None:
                raise ValueError(f"Math node '{self.id}' ({self.nodeType}) forbids field '{key}'.")

        if self.nodeType == "equation" and self.operator != "=":
            raise ValueError("Equation root node operator must be '='.")
        if self.nodeType == "binary" and self.operator not in ("×", "+", "−"):
            raise ValueError("Binary operator must be one of '×', '+', or '−'.")
        if self.nodeType == "symbol" and not _SAFE_MATH_SYMBOL_RE.match(self.symbol or ""):
            raise ValueError(f"Invalid math symbol '{self.symbol}'.")
        return self


MathNode.model_rebuild()


def _validate_math_tree_bounds(root: MathNode) -> None:
    seen_ids: set[str] = set()
    node_count = 0

    def walk(node: MathNode, depth: int) -> None:
        nonlocal node_count
        if depth > MAX_MATH_TREE_DEPTH:
            raise ValueError(f"Math expression tree exceeds max depth {MAX_MATH_TREE_DEPTH}.")
        node_count += 1
        if node_count > MAX_MATH_TREE_NODES:
            raise ValueError(f"Math expression tree exceeds max nodes {MAX_MATH_TREE_NODES}.")
        if node.id in seen_ids:
            raise ValueError(f"Duplicate math node ID '{node.id}'.")
        seen_ids.add(node.id)
        for child in (
            node.left,
            node.right,
            node.numerator,
            node.denominator,
            node.base,
            node.exponent,
            node.subscript,
        ):
            if child is not None:
                walk(child, depth + 1)

    walk(root, 1)


class EquationWorkedExample(BaseModel):
    model_config = STRICT_CONFIG

    titleHi: str = Field(min_length=1)
    titleEn: str = Field(min_length=1)
    voltageV: float
    resistanceOhm: float
    expectedCurrentA: float
    summaryHi: str = Field(min_length=1)

    @model_validator(mode="after")
    def validate_ohms_law_arithmetic(self) -> EquationWorkedExample:
        if not (
            is_finite_number(self.voltageV)
            and is_finite_number(self.resistanceOhm)
            and is_finite_number(self.expectedCurrentA)
        ):
            raise ValueError("Worked example values must be finite numbers.")
        if self.resistanceOhm <= 0:
            raise ValueError("Resistance must be greater than zero ohms.")
        computed = self.voltageV / self.resistanceOhm
        if abs(computed - self.expectedCurrentA) > 1e-6:
            raise ValueError(
                f"Expected current {self.expectedCurrentA} A disagrees with {self.voltageV} V / {self.resistanceOhm} Ω = {computed}."
            )
        return self


class EquationSection(BaseModel):
    model_config = STRICT_CONFIG

    titleHi: str = Field(min_length=1)
    # Kept optional when a validated expression tree supplies safe MathML on the client.
    # Never inject raw model-generated markup directly into the DOM.
    mathml: str | None = None
    spokenHi: str = Field(min_length=1)
    id: str | None = None
    titleEn: str | None = None
    plainText: str | None = None
    source: str | None = None
    sourceRef: str | None = None
    provenance: ProvenanceLabel = "original_demo"
    tree: MathNode | None = None
    terms: list[EquationTerm] | None = None
    workedExample: EquationWorkedExample | None = None
    pronunciationNoteHi: str | None = None

    @field_validator("id")
    @classmethod
    def validate_equation_id(cls, value: str | None) -> str | None:
        if value is not None and not is_stable_id(value):
            raise ValueError(f"Equation ID '{value}' must be a language-independent ASCII ID.")
        return value

    @field_validator("mathml")
    @classmethod
    def reject_unsafe_mathml_text(cls, value: str | None) -> str | None:
        if value is not None:
            stripped = value.strip()
            if not stripped:
                raise ValueError("mathml text cannot be empty when supplied.")
            if _UNSAFE_MARKUP_RE.search(stripped):
                raise ValueError("Unsafe markup rejected inside equation mathml text.")
        return value

    @model_validator(mode="after")
    def validate_equation_source(self) -> EquationSection:
        if self.tree is None and not self.mathml:
            raise ValueError("EquationSection requires either a validated expression 'tree' or 'mathml' text.")
        if self.tree is not None:
            _validate_math_tree_bounds(self.tree)
        return self


class PracticeOption(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1, max_length=40)
    textHi: str = Field(min_length=1, max_length=240)

    @field_validator("id")
    @classmethod
    def validate_option_id(cls, value: str) -> str:
        if not is_stable_id(value):
            raise ValueError(f"Practice option ID '{value}' must be an ASCII ID.")
        return value

    @field_validator("textHi")
    @classmethod
    def reject_unsafe_option_text(cls, value: str) -> str:
        if _UNSAFE_MARKUP_RE.search(value):
            raise ValueError("Unsafe markup rejected in practice option text.")
        bad = find_malformed_numbers(value)
        if bad:
            raise ValueError(f"Malformed number(s) in practice option: {', '.join(bad)}.")
        return value


class PracticeRemediation(BaseModel):
    model_config = STRICT_CONFIG

    targetKind: Literal["component", "graph_point", "equation_term"]
    targetId: str = Field(min_length=1, max_length=64)
    targetLabelHi: str = Field(min_length=1, max_length=120)
    guidanceHi: str = Field(min_length=1, max_length=320)


class PracticeArithmeticCheck(BaseModel):
    model_config = STRICT_CONFIG

    form: Literal[
        "ohms_law_current",
        "ohms_law_voltage",
        "ohms_law_resistance",
        "current_charge_time",
    ]
    operandA: float
    operandB: float
    expectedValue: float
    unit: str = Field(min_length=1, max_length=24)

    @model_validator(mode="after")
    def verify_expected_value(self) -> PracticeArithmeticCheck:
        verify_practice_arithmetic(self.form, self.operandA, self.operandB, self.expectedValue)
        return self


class PracticeItem(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1, max_length=64)
    promptHi: str = Field(min_length=1, max_length=500)
    answerHi: str = Field(min_length=1, max_length=300)
    # Optional rich practice fields keep existing simple {id, promptHi, answerHi} packs valid.
    concept: str | None = Field(default=None, max_length=80)
    explanationHi: str | None = Field(default=None, max_length=600)
    simpleExplanationHi: str | None = Field(default=None, max_length=500)
    hintHi: str | None = Field(default=None, max_length=400)
    options: list[PracticeOption] | None = None
    correctOptionId: str | None = Field(default=None, max_length=40)
    sourceRefs: list[str] | None = None
    remediation: PracticeRemediation | None = None
    equivalentItemId: str | None = Field(default=None, max_length=64)
    arithmeticCheck: PracticeArithmeticCheck | None = None
    provenance: ProvenanceLabel = "original_demo"
    bank: Literal["practice"] = "practice"

    @field_validator("id")
    @classmethod
    def validate_practice_id(cls, value: str) -> str:
        if not is_stable_id(value):
            raise ValueError(f"Practice item ID '{value}' must be an ASCII ID.")
        return value

    @field_validator("promptHi", "answerHi", "explanationHi", "simpleExplanationHi", "hintHi")
    @classmethod
    def reject_unsafe_or_malformed(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if _UNSAFE_MARKUP_RE.search(value):
            raise ValueError("Unsafe markup rejected inside practice text.")
        bad = find_malformed_numbers(value)
        if bad:
            raise ValueError(f"Malformed number(s) in practice text: {', '.join(bad)}.")
        return value

    @model_validator(mode="after")
    def validate_options_and_answer_key(self) -> PracticeItem:
        if self.options is not None:
            if len(self.options) < 2 or len(self.options) > 4:
                raise ValueError("Practice item requires between 2 and 4 unambiguous options.")
            seen_ids: set[str] = set()
            seen_texts: set[str] = set()
            for opt in self.options:
                if opt.id in seen_ids:
                    raise ValueError(f"Duplicate option ID '{opt.id}' in practice item '{self.id}'.")
                seen_ids.add(opt.id)
                norm = normalize_option_text(opt.textHi)
                if norm in seen_texts:
                    raise ValueError(f"Duplicate option text '{opt.textHi}' in practice item '{self.id}'.")
                seen_texts.add(norm)
            if not self.correctOptionId or self.correctOptionId not in seen_ids:
                raise ValueError(
                    f"Practice item '{self.id}' answer key '{self.correctOptionId}' is not a valid option ID."
                )
        elif self.correctOptionId is not None:
            raise ValueError("correctOptionId requires options to be provided.")
        return self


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


class SectionKind(str):
    pass


PackSectionKind = Literal["overview", "diagram", "graph", "equation", "practice", "summary"]


class PackSection(BaseModel):
    model_config = STRICT_CONFIG

    id: str = Field(min_length=1, max_length=64)
    kind: PackSectionKind
    titleHi: str = Field(min_length=1, max_length=160)
    titleEn: str | None = Field(default=None, max_length=160)
    order: int = Field(ge=1)
    itemId: str = Field(min_length=1, max_length=64)
    sourcePage: int | None = Field(default=None, ge=1)
    cropBox: tuple[float, float, float, float] | None = None
    summaryHi: str | None = Field(default=None, max_length=400)

    @field_validator("id", "itemId")
    @classmethod
    def validate_section_ids(cls, value: str) -> str:
        if not is_stable_id(value):
            raise ValueError(f"Section identifier '{value}' must be an ASCII ID.")
        return value

    @field_validator("cropBox")
    @classmethod
    def validate_section_crop(
        cls, value: tuple[float, float, float, float] | None
    ) -> tuple[float, float, float, float] | None:
        return validate_normalized_box(value) if value is not None else None


class CoverageLedger(BaseModel):
    model_config = STRICT_CONFIG

    totalPagesInFile: int = Field(ge=0)
    pagesExamined: int = Field(ge=0)
    candidatesIdentified: int = Field(ge=0)
    # Educator-defined inventory denominator (never derived from model guesses alone).
    educatorExpectedElements: int = Field(ge=0)
    publishedObjects: int = Field(ge=0)
    missingOrUnsupported: list[str] = Field(default_factory=list)
    reviewMinutes: float = Field(ge=0)
    packageBytes: int = Field(ge=0)
    isCompleteChapter: bool
    scopeLabelHi: str = Field(min_length=1)
    scopeLabelEn: str = Field(min_length=1)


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
    # Optional v1-compatible chapter index & honest coverage ledger (old packs stay valid).
    sections: list[PackSection] | None = None
    coverage: CoverageLedger | None = None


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


class OfflineManifestAsset(BaseModel):
    model_config = STRICT_CONFIG

    id: str
    kind: str
    path: str
    mediaType: str
    byteLength: int = Field(ge=0)
    sha256: str = Field(min_length=64, max_length=64)
    clipId: str | None = None


class OfflinePackManifest(BaseModel):
    model_config = STRICT_CONFIG

    packId: str
    version: int = Field(ge=1)
    versionTag: str
    schemaVersion: str
    provenance: ProvenanceLabel
    packPath: str
    packByteLength: int = Field(ge=0)
    packSha256: str = Field(min_length=64, max_length=64)
    hasFullAudio: bool
    missingEssentialClipIds: list[str]
    assets: list[OfflineManifestAsset]
    totalBytes: int = Field(ge=0)
