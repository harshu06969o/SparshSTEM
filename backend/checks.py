"""Reusable integrity checks for language-independent diagram IDs, boxes, links, and reviews."""

from __future__ import annotations

import math
import re
import unicodedata
from collections.abc import Mapping, Sequence
from typing import Any

# Stable IDs use ASCII letters, digits, hyphens, or underscores so UI language never changes IDs.
STABLE_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")

# Small tolerance avoids rejecting valid unit coordinates due to IEEE-754 rounding (e.g. 0.1 + 0.2).
BOX_FLOAT_TOLERANCE = 1e-9

# Classroom plausibility checks for Class 10 Vidyut text (flag extreme typos without blocking valid physics).
UNIT_VALUE_RE = re.compile(
    r"(-?\d+(?:\.\d+)?)\s*(V|volt|volts|वोल्ट|A|amp|amps|एम्पियर|Ω|ohm|ohms|ओम|W|watt|watts|वाट)\b",
    re.IGNORECASE,
)

KIND_CONFLICT_TERMS: dict[str, tuple[str, ...]] = {
    "ammeter": ("voltmeter", "वोल्टमीटर", "bulb", "बल्ब", "cell", "सेल"),
    "voltmeter": ("ammeter", "एमीटर", "bulb", "बल्ब", "cell", "सेल"),
    "cell": ("ammeter", "एमीटर", "voltmeter", "वोल्टमीटर", "bulb", "बल्ब"),
    "bulb": ("ammeter", "एमीटर", "voltmeter", "वोल्टमीटर", "cell", "सेल"),
    "switch": ("ammeter", "एमीटर", "voltmeter", "वोल्टमीटर", "bulb", "बल्ब"),
}


def is_stable_id(value: Any) -> bool:
    return isinstance(value, str) and bool(STABLE_ID_PATTERN.match(value))


def is_finite_number(value: Any) -> bool:
    # Reject booleans explicitly because bool subclasses int in Python.
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def validate_normalized_box(value: Sequence[float]) -> tuple[float, float, float, float]:
    """Validate a top-left normalized [x, y, width, height] box inside [0, 1]."""
    if len(value) != 4:
        raise ValueError("Box must contain exactly 4 numbers: [x, y, width, height].")
    if not all(is_finite_number(coord) for coord in value):
        raise ValueError("Box coordinates must be finite numbers.")

    x, y, width, height = (float(coord) for coord in value)
    if x < 0.0 or y < 0.0 or x > 1.0 or y > 1.0:
        raise ValueError("Box origin [x, y] must stay within [0, 1].")
    if width <= 0.0 or height <= 0.0:
        raise ValueError("Box width and height must be greater than 0.")
    if x + width > 1.0 + BOX_FLOAT_TOLERANCE or y + height > 1.0 + BOX_FLOAT_TOLERANCE:
        raise ValueError("Box must stay inside the normalized [0, 1] canvas.")
    return (x, y, width, height)


def check_graph_and_traversal(
    part_ids_list: Sequence[str],
    links: Sequence[tuple[str, str, str]],
    traversal: Sequence[str],
    require_connected_traversal: bool = True,
) -> list[str]:
    """Return all integrity errors for parts, undirected links (id, from, to), and traversal."""
    errors: list[str] = []

    part_ids = _collect_unique_stable_ids(part_ids_list, "part", errors)
    _collect_unique_stable_ids([link_id for link_id, _, _ in links], "link", errors)

    undirected_edges: set[frozenset[str]] = set()
    for link_id, from_id, to_id in links:
        if not is_stable_id(from_id) or not is_stable_id(to_id):
            errors.append(
                f"Link '{link_id}' must use language-independent ASCII IDs "
                f"('{from_id}', '{to_id}')."
            )
            continue
        if from_id == to_id:
            errors.append(f"Link '{link_id}' cannot connect '{from_id}' to itself.")
            continue
        if from_id not in part_ids or to_id not in part_ids:
            errors.append(
                f"Link '{link_id}' references unknown part ID ('{from_id}', '{to_id}')."
            )
            continue
        edge = frozenset((from_id, to_id))
        if edge in undirected_edges:
            errors.append(
                f"Duplicate undirected link between '{from_id}' and '{to_id}'."
            )
            continue
        undirected_edges.add(edge)

    if not traversal:
        errors.append("Traversal must contain at least one part ID.")
        return errors

    traversal_ids = _collect_unique_stable_ids(traversal, "traversal", errors)
    unknown_in_traversal = sorted(traversal_ids - part_ids)
    if unknown_in_traversal:
        errors.append(f"Traversal references unknown part IDs: {unknown_in_traversal}.")

    missing_in_traversal = sorted(part_ids - traversal_ids)
    if missing_in_traversal:
        errors.append(
            f"Traversal must visit every part; missing: {missing_in_traversal}."
        )

    # Every consecutive step must follow a verified edge when strict chain traversal is required.
    if require_connected_traversal:
        for current_id, next_id in zip(traversal, traversal[1:]):
            if frozenset((current_id, next_id)) not in undirected_edges:
                errors.append(
                    f"Traversal step '{current_id}' -> '{next_id}' has no matching link."
                )

    return errors


def check_diagram_dict(diagram: Mapping[str, Any]) -> list[str]:
    """Validate a raw diagram dictionary (useful for pre-flight checks and unit tests)."""
    errors: list[str] = []
    diagram_id = diagram.get("id")
    if not is_stable_id(diagram_id):
        errors.append(f"Diagram ID '{diagram_id}' is missing or not language-independent.")

    raw_parts = diagram.get("parts")
    if not isinstance(raw_parts, list) or len(raw_parts) == 0:
        errors.append("Diagram must contain a non-empty 'parts' list.")
        return errors

    part_ids: list[str] = []
    for index, part in enumerate(raw_parts):
        if not isinstance(part, Mapping):
            errors.append(f"Part at index {index} must be an object.")
            continue
        part_ids.append(part.get("id", ""))
        box = part.get("box")
        if not isinstance(box, (list, tuple)):
            errors.append(f"Part '{part.get('id', index)}' is missing a valid box list.")
            continue
        try:
            validate_normalized_box(box)
        except ValueError as exc:
            errors.append(f"Part '{part.get('id', index)}' has invalid box: {exc}")

    raw_links = diagram.get("links")
    link_tuples: list[tuple[str, str, str]] = []
    if not isinstance(raw_links, list):
        errors.append("Diagram must contain a 'links' list.")
    else:
        for index, link in enumerate(raw_links):
            if not isinstance(link, Mapping):
                errors.append(f"Link at index {index} must be an object.")
                continue
            link_tuples.append(
                (link.get("id", ""), link.get("fromId", ""), link.get("toId", ""))
            )

    raw_traversal = diagram.get("traversal")
    traversal = raw_traversal if isinstance(raw_traversal, list) else []
    errors.extend(check_graph_and_traversal(part_ids, link_tuples, traversal))
    return errors


def _issue(code: str, severity: str, field: str, target_id: str, message: str) -> dict[str, str]:
    return {
        "code": code,
        "severity": severity,
        "field": field,
        "targetId": target_id,
        "message": message,
    }


def _check_plausible_units(text: str, field: str, target_id: str, issues: list[dict[str, str]]) -> None:
    for raw_num, raw_unit in UNIT_VALUE_RE.findall(text):
        val = float(raw_num)
        unit = raw_unit.lower()
        if unit in ("ω", "ohm", "ohms", "ओम") and val < 0:
            issues.append(
                _issue(
                    "implausible_unit",
                    "error",
                    field,
                    target_id,
                    f"Resistance value '{raw_num} {raw_unit}' cannot be negative.",
                )
            )
        elif unit in ("v", "volt", "volts", "वोल्ट") and abs(val) > 1000:
            issues.append(
                _issue(
                    "implausible_unit",
                    "warning",
                    field,
                    target_id,
                    f"Voltage '{raw_num} {raw_unit}' looks unusually high for a Class 10 lab cell.",
                )
            )
        elif unit in ("a", "amp", "amps", "एम्पियर") and abs(val) > 100:
            issues.append(
                _issue(
                    "implausible_unit",
                    "warning",
                    field,
                    target_id,
                    f"Current '{raw_num} {raw_unit}' looks unusually high for a Class 10 circuit.",
                )
            )
        elif unit in ("w", "watt", "watts", "वाट") and val < 0:
            issues.append(
                _issue(
                    "implausible_unit",
                    "error",
                    field,
                    target_id,
                    f"Power value '{raw_num} {raw_unit}' cannot be negative.",
                )
            )


def evaluate_simple_loop_eligibility(
    parts: Sequence[Mapping[str, Any]],
    connections: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """Verify strict single-loop eligibility (1 cell, closed key, bulb, series ammeter)."""
    reasons: list[str] = []
    part_map = {str(p.get("id", "")): p for p in parts if is_stable_id(p.get("id"))}
    if len(parts) != 4 or len(part_map) != 4:
        reasons.append("Full experiment requires exactly 4 unique parts (cell, closed key, bulb, ammeter).")

    counts: dict[str, int] = {}
    for part in part_map.values():
        kind = str(part.get("kind", "other"))
        counts[kind] = counts.get(kind, 0) + 1
    required = {"cell": 1, "switch": 1, "bulb": 1, "ammeter": 1}
    if counts != required:
        reasons.append("Expected 1 cell, 1 switch (closed key), 1 bulb, and 1 series ammeter.")

    adjacency: dict[str, set[str]] = {pid: set() for pid in part_map}
    edges: set[frozenset[str]] = set()
    for conn in connections:
        src = str(conn.get("fromId", ""))
        dst = str(conn.get("toId", ""))
        if src not in part_map or dst not in part_map or src == dst:
            continue
        edge = frozenset((src, dst))
        if edge in edges:
            continue
        edges.add(edge)
        adjacency[src].add(dst)
        adjacency[dst].add(src)

    if len(part_map) >= 3:
        bad_degree = sorted(pid for pid, nbrs in adjacency.items() if len(nbrs) != 2)
        if bad_degree:
            reasons.append(
                f"Every part must have exactly 2 wire connections (degree 2); check: {', '.join(bad_degree)}."
            )
        start = next(iter(part_map))
        seen = {start}
        stack = [start]
        while stack:
            curr = stack.pop()
            for nbr in adjacency.get(curr, set()):
                if nbr not in seen:
                    seen.add(nbr)
                    stack.append(nbr)
        if len(seen) != len(part_map):
            reasons.append("Circuit parts are not connected in one single closed loop.")

    switch_parts = [p for p in part_map.values() if p.get("kind") == "switch"]
    for sw in switch_parts:
        label_text = f"{sw.get('nameHi', '')} {sw.get('nameEn', '')}".lower()
        if "खुली" in label_text or "open" in label_text:
            reasons.append("Switch label indicates an open key; full closed-loop demo requires a closed key.")

    cell_parts = [p for p in part_map.values() if p.get("kind") == "cell"]
    bulb_parts = [p for p in part_map.values() if p.get("kind") == "bulb"]
    if len(cell_parts) == 1 and len(bulb_parts) == 1:
        cell_id = str(cell_parts[0]["id"])
        bulb_id = str(bulb_parts[0]["id"])
        if bulb_id in adjacency.get(cell_id, set()):
            reasons.append("Cell links directly to bulb; expected cell → key → bulb → ammeter → cell series loop.")

    eligible = len(reasons) == 0
    return {
        "simulationEligible": eligible,
        "viewMode": "simple_series_loop" if eligible else "accessible_list_only",
        "reasons": reasons,
        "ruleNote": "A line crossing does not prove a junction, and a rule pass cannot establish visual truth.",
    }


MALFORMED_NUMBER_RE = re.compile(
    r"(?:\d+\.{2,}\d*|\d+\.\d+\.\d+|\b\d+[eE][+-]?\d{3,}\b|\bNaN\b|\bInfinity\b|-Infinity)",
    re.IGNORECASE,
)

SUPPORTED_ARITHMETIC_FORMS = frozenset(
    {
        "ohms_law_current",
        "ohms_law_voltage",
        "ohms_law_resistance",
        "current_charge_time",
    }
)


def normalize_option_text(text: str) -> str:
    """Normalize option strings so visually identical duplicate choices are caught."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", text or "")).strip().casefold()


def find_malformed_numbers(text: str) -> list[str]:
    """Flag obvious malformed numeric tokens such as 6..0, NaN, Infinity, or huge exponents."""
    return MALFORMED_NUMBER_RE.findall(text or "")


def verify_practice_arithmetic(
    form: str,
    operand_a: float,
    operand_b: float,
    expected_value: float,
    tolerance: float = 1e-5,
) -> float:
    """Check supported Class 10 Vidyut arithmetic deterministically using trusted code."""
    if form not in SUPPORTED_ARITHMETIC_FORMS:
        raise ValueError(f"Unsupported arithmetic check form '{form}'.")
    if not (
        is_finite_number(operand_a)
        and is_finite_number(operand_b)
        and is_finite_number(expected_value)
    ):
        raise ValueError("Arithmetic operands and expectedValue must be finite numbers.")

    if form == "ohms_law_current":
        if operand_b <= 0:
            raise ValueError("Resistance (R) must be greater than zero ohms.")
        computed = operand_a / operand_b
    elif form == "ohms_law_voltage":
        if operand_b < 0:
            raise ValueError("Resistance (R) cannot be negative.")
        computed = operand_a * operand_b
    elif form == "ohms_law_resistance":
        if operand_b <= 0:
            raise ValueError("Current (I) must be greater than zero amperes.")
        computed = operand_a / operand_b
    else:  # current_charge_time
        if operand_b <= 0:
            raise ValueError("Time (t) must be greater than zero seconds.")
        computed = operand_a / operand_b

    if abs(computed - expected_value) > tolerance:
        raise ValueError(
            f"Expected value {expected_value} disagrees with trusted computation {round(computed, 6)} for '{form}'."
        )
    return round(computed, 6)


def check_practice_items(
    items: Sequence[Mapping[str, Any]],
    allowed_evidence_refs: Sequence[str] | None = None,
) -> list[dict[str, str]]:
    """Validate draft or teacher-imported practice items and return field-linked issues."""
    issues: list[dict[str, str]] = []
    allowed_set = set(allowed_evidence_refs) if allowed_evidence_refs is not None else None
    seen_ids: set[str] = set()

    for index, item in enumerate(items):
        qid = str(item.get("id", "")).strip()
        anchor = qid or f"q_idx_{index}"
        field_base = f"practice:{anchor}"

        if not is_stable_id(qid):
            issues.append(
                _issue(
                    "invalid_practice_id",
                    "error",
                    "practice-section",
                    anchor,
                    f"Practice item #{index + 1} ID '{qid}' must be an ASCII ID.",
                )
            )
        elif qid in seen_ids:
            issues.append(
                _issue(
                    "duplicate_practice_id",
                    "error",
                    field_base,
                    anchor,
                    f"Duplicate practice question ID '{qid}'.",
                )
            )
        else:
            seen_ids.add(qid)

        prompt_hi = str(item.get("promptHi") or item.get("questionHi") or "").strip()
        if not prompt_hi:
            issues.append(
                _issue("missing_practice_prompt", "error", field_base, anchor, f"Practice item '{anchor}' needs a question.")
            )
        else:
            bad_nums = find_malformed_numbers(prompt_hi)
            if bad_nums:
                issues.append(
                    _issue(
                        "malformed_number",
                        "error",
                        field_base,
                        anchor,
                        f"Practice item '{anchor}' contains malformed number(s): {', '.join(bad_nums)}.",
                    )
                )

        options = item.get("options")
        correct_id = item.get("correctOptionId")
        if options is not None:
            if not isinstance(options, list) or len(options) < 2 or len(options) > 4:
                issues.append(
                    _issue(
                        "invalid_option_count",
                        "error",
                        field_base,
                        anchor,
                        f"Practice item '{anchor}' must provide between 2 and 4 unambiguous options.",
                    )
                )
            else:
                opt_ids: set[str] = set()
                opt_texts: set[str] = set()
                for opt in options:
                    oid = str(opt.get("id", "")).strip()
                    otext = str(opt.get("textHi", "")).strip()
                    if not is_stable_id(oid):
                        issues.append(
                            _issue("invalid_option_id", "error", field_base, anchor, f"Option ID '{oid}' in '{anchor}' must be ASCII.")
                        )
                    elif oid in opt_ids:
                        issues.append(
                            _issue("duplicate_option_id", "error", field_base, anchor, f"Duplicate option ID '{oid}' in '{anchor}'.")
                        )
                    else:
                        opt_ids.add(oid)

                    norm_text = normalize_option_text(otext)
                    if not norm_text:
                        issues.append(
                            _issue("empty_option_text", "error", field_base, anchor, f"Option '{oid}' in '{anchor}' cannot be empty.")
                        )
                    elif norm_text in opt_texts:
                        issues.append(
                            _issue("duplicate_option_text", "error", field_base, anchor, f"Duplicate choice text '{otext}' in '{anchor}'.")
                        )
                    else:
                        opt_texts.add(norm_text)

                    bad_opt_nums = find_malformed_numbers(otext)
                    if bad_opt_nums:
                        issues.append(
                            _issue(
                                "malformed_number",
                                "error",
                                field_base,
                                anchor,
                                f"Option '{oid}' in '{anchor}' contains malformed number(s): {', '.join(bad_opt_nums)}.",
                            )
                        )

                if not correct_id or str(correct_id).strip() not in opt_ids:
                    issues.append(
                        _issue(
                            "invalid_answer_key",
                            "error",
                            field_base,
                            anchor,
                            f"Practice item '{anchor}' answer key '{correct_id}' does not match any option ID.",
                        )
                    )
        elif correct_id is not None:
            issues.append(
                _issue(
                    "invalid_answer_key",
                    "error",
                    field_base,
                    anchor,
                    f"Practice item '{anchor}' sets correctOptionId without options.",
                )
            )

        explanation = str(item.get("explanationHi") or "").strip()
        if explanation:
            bad_exp_nums = find_malformed_numbers(explanation)
            if bad_exp_nums:
                issues.append(
                    _issue(
                        "malformed_number",
                        "error",
                        field_base,
                        anchor,
                        f"Explanation in '{anchor}' contains malformed number(s): {', '.join(bad_exp_nums)}.",
                    )
                )

        source_refs = item.get("sourceRefs")
        if allowed_set is not None and source_refs is not None:
            if len(source_refs) == 0:
                issues.append(
                    _issue("missing_source_ref", "error", field_base, anchor, f"Practice item '{anchor}' needs at least one reviewed source ID.")
                )
            else:
                bad_refs = [ref for ref in source_refs if ref not in allowed_set]
                if bad_refs:
                    issues.append(
                        _issue(
                            "unsupported_citation",
                            "error",
                            field_base,
                            anchor,
                            f"Practice item '{anchor}' cites unsupported source ID(s): {', '.join(bad_refs)}.",
                        )
                    )

        arith = item.get("arithmeticCheck")
        if isinstance(arith, Mapping):
            try:
                verify_practice_arithmetic(
                    form=str(arith.get("form", "")),
                    operand_a=arith.get("operandA"),
                    operand_b=arith.get("operandB"),
                    expected_value=arith.get("expectedValue"),
                )
            except (ValueError, TypeError) as exc:
                issues.append(
                    _issue(
                        "arithmetic_mismatch",
                        "error",
                        field_base,
                        anchor,
                        f"Practice item '{anchor}' arithmetic check failed: {exc}",
                    )
                )

    return issues


def check_review_content(
    content: Mapping[str, Any],
    allowed_evidence_refs: Sequence[str] | None = None,
) -> dict[str, Any]:
    """Run all human-review checks and return field-linked plain-language issues + loop status."""
    issues: list[dict[str, str]] = []
    overview = str(content.get("overviewHi", "")).strip()
    if not overview:
        issues.append(_issue("missing_overview", "error", "overviewHi", "overviewHi", "Hindi overview cannot be empty."))
    else:
        _check_plausible_units(overview, "overviewHi", "overviewHi", issues)

    parts = content.get("parts") or []
    connections = content.get("connections") or []
    unresolved = content.get("unresolvedItems") or []
    allowed_refs = set(allowed_evidence_refs) if allowed_evidence_refs is not None else None

    if not parts:
        issues.append(_issue("missing_parts", "error", "parts-section", "parts", "Add at least one circuit part before publishing."))

    seen_part_ids: set[str] = set()
    valid_part_ids: set[str] = set()
    for index, part in enumerate(parts):
        pid = str(part.get("id", "")).strip()
        anchor = pid or f"idx_{index}"
        if not is_stable_id(pid):
            issues.append(
                _issue(
                    "invalid_part_id",
                    "error",
                    f"part:{anchor}:id",
                    anchor,
                    f"Part #{index + 1} ID '{pid}' must use ASCII letters, digits, '-' or '_'.",
                )
            )
        elif pid in seen_part_ids:
            issues.append(
                _issue(
                    "duplicate_part_id",
                    "error",
                    f"part:{anchor}:id",
                    anchor,
                    f"Part ID '{pid}' is used more than once. Each part needs a unique ID.",
                )
            )
        else:
            seen_part_ids.add(pid)
            valid_part_ids.add(pid)

        name_hi = str(part.get("nameHi", "")).strip()
        name_en = str(part.get("nameEn", "")).strip()
        purpose_hi = str(part.get("inferredPurposeHi", "")).strip()
        kind = str(part.get("kind", "other")).strip()

        if not name_hi:
            issues.append(_issue("missing_name_hi", "error", f"part:{anchor}:nameHi", anchor, f"Part '{anchor}' is missing a Hindi name."))
        if not name_en:
            issues.append(_issue("missing_name_en", "error", f"part:{anchor}:nameEn", anchor, f"Part '{anchor}' is missing an English name."))
        if not purpose_hi:
            issues.append(_issue("missing_explanation", "error", f"part:{anchor}:inferredPurposeHi", anchor, f"Part '{anchor}' is missing a Hindi explanation."))

        combined_label = f"{name_hi} {name_en}".lower()
        for conflict in KIND_CONFLICT_TERMS.get(kind, ()):
            if conflict in combined_label:
                issues.append(
                    _issue(
                        "label_kind_mismatch",
                        "error",
                        f"part:{anchor}:nameHi",
                        anchor,
                        f"Part '{anchor}' has kind '{kind}', but its label mentions '{conflict}'.",
                    )
                )
                break

        _check_plausible_units(f"{name_hi} {name_en} {purpose_hi}", f"part:{anchor}:inferredPurposeHi", anchor, issues)

        box = part.get("box")
        try:
            validate_normalized_box(box if isinstance(box, (list, tuple)) else [])
        except ValueError as exc:
            issues.append(_issue("invalid_box", "error", f"part:{anchor}:box", anchor, f"Part '{anchor}' box error: {exc}"))

        refs = part.get("evidenceRefs") or []
        if allowed_refs is not None:
            bad_refs = [ref for ref in refs if ref not in allowed_refs]
            if bad_refs:
                issues.append(
                    _issue(
                        "bad_evidence_ref",
                        "error",
                        f"part:{anchor}:evidenceRefs",
                        anchor,
                        f"Part '{anchor}' cites unknown source reference(s): {', '.join(bad_refs)}.",
                    )
                )
        if not refs:
            issues.append(
                _issue(
                    "missing_evidence_ref",
                    "warning",
                    f"part:{anchor}:evidenceRefs",
                    anchor,
                    f"Part '{anchor}' has no source reference attached.",
                )
            )

    seen_conn_ids: set[str] = set()
    undirected_edges: set[frozenset[str]] = set()
    for index, conn in enumerate(connections):
        cid = str(conn.get("id", "")).strip()
        anchor = cid or f"conn_idx_{index}"
        if not is_stable_id(cid):
            issues.append(
                _issue("invalid_conn_id", "error", f"conn:{anchor}:id", anchor, f"Connection #{index + 1} ID '{cid}' must be ASCII.")
            )
        elif cid in seen_conn_ids:
            issues.append(
                _issue("duplicate_conn_id", "error", f"conn:{anchor}:id", anchor, f"Connection ID '{cid}' is duplicated.")
            )
        else:
            seen_conn_ids.add(cid)

        from_id = str(conn.get("fromId", "")).strip()
        to_id = str(conn.get("toId", "")).strip()
        if from_id not in valid_part_ids:
            issues.append(
                _issue("missing_endpoint", "error", f"conn:{anchor}:fromId", anchor, f"Connection '{anchor}' starts at unknown part '{from_id}'.")
            )
        if to_id not in valid_part_ids:
            issues.append(
                _issue("missing_endpoint", "error", f"conn:{anchor}:toId", anchor, f"Connection '{anchor}' ends at unknown part '{to_id}'.")
            )
        if from_id and from_id == to_id:
            issues.append(
                _issue("self_link", "error", f"conn:{anchor}:toId", anchor, f"Connection '{anchor}' cannot link '{from_id}' to itself.")
            )
        elif from_id in valid_part_ids and to_id in valid_part_ids:
            edge = frozenset((from_id, to_id))
            if edge in undirected_edges:
                issues.append(
                    _issue(
                        "duplicate_link",
                        "error",
                        f"conn:{anchor}:toId",
                        anchor,
                        f"Duplicate connection between '{from_id}' and '{to_id}'.",
                    )
                )
            else:
                undirected_edges.add(edge)

        desc = str(conn.get("descriptionHi", "")).strip()
        if not desc:
            issues.append(
                _issue("missing_conn_desc", "warning", f"conn:{anchor}:descriptionHi", anchor, f"Connection '{anchor}' has no Hindi description.")
            )
        else:
            _check_plausible_units(desc, f"conn:{anchor}:descriptionHi", anchor, issues)

        refs = conn.get("evidenceRefs") or []
        if allowed_refs is not None:
            bad_refs = [ref for ref in refs if ref not in allowed_refs]
            if bad_refs:
                issues.append(
                    _issue(
                        "bad_evidence_ref",
                        "error",
                        f"conn:{anchor}:evidenceRefs",
                        anchor,
                        f"Connection '{anchor}' cites unknown source reference(s): {', '.join(bad_refs)}.",
                    )
                )

    for idx, item in enumerate(unresolved):
        if str(item).strip():
            issues.append(
                _issue(
                    "unresolved_item",
                    "error",
                    "unresolvedItems",
                    f"unresolved_{idx}",
                    f"Unresolved item must be resolved before publish: {item}",
                )
            )

    practice_items = content.get("practice")
    if isinstance(practice_items, list) and practice_items:
        # Include reviewed part/connection IDs alongside page/crop evidence refs for practice citations.
        practice_allowed_refs: list[str] | None = None
        if allowed_evidence_refs is not None:
            practice_allowed_refs = list(allowed_evidence_refs) + sorted(valid_part_ids) + sorted(seen_conn_ids)
        issues.extend(check_practice_items(practice_items, allowed_evidence_refs=practice_allowed_refs))

    simple_loop = evaluate_simple_loop_eligibility(parts, connections)
    blocking_count = sum(1 for item in issues if item["severity"] == "error")
    return {
        "issues": issues,
        "blockingCount": blocking_count,
        "warningCount": sum(1 for item in issues if item["severity"] == "warning"),
        "canPublish": blocking_count == 0,
        "simpleLoop": simple_loop,
    }


def _collect_unique_stable_ids(
    ids: Sequence[str], label: str, errors: list[str]
) -> set[str]:
    seen: set[str] = set()
    for item_id in ids:
        if not is_stable_id(item_id):
            errors.append(
                f"Invalid or missing {label} ID '{item_id}' "
                "(use ASCII letters, digits, '-' or '_')."
            )
            continue
        if item_id in seen:
            errors.append(f"Duplicate {label} ID '{item_id}'.")
            continue
        seen.add(item_id)
    return seen
