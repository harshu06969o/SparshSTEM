"""Reusable integrity checks for language-independent diagram IDs, boxes, links, and traversals."""

from __future__ import annotations

import math
import re
from collections.abc import Mapping, Sequence
from typing import Any

# Stable IDs use ASCII letters, digits, hyphens, or underscores so UI language never changes IDs.
STABLE_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")

# Small tolerance avoids rejecting valid unit coordinates due to IEEE-754 rounding (e.g. 0.1 + 0.2).
BOX_FLOAT_TOLERANCE = 1e-9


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

    # Every consecutive step must follow an existing verified undirected wire link.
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
