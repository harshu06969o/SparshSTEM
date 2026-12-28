"""Local paired-evaluation CSV analyzer and separate model-vs-educator accuracy helper."""

from __future__ import annotations

import csv
import io
import math
import statistics
from pathlib import Path
from typing import Any

REQUIRED_CSV_COLUMNS = (
    "participant_code",
    "device_class",
    "tool",
    "order",
    "form",
    "independent_correct_elements",
    "required_elements_total",
    "quiz_correct",
    "quiz_total",
    "completed",
    "assistance_given",
    "seconds_total",
)

ALLOWED_TOOLS = frozenset({"baseline_pdf", "app"})
TARGET_APP_ACCESS_PCT = 90.0
TARGET_QUIZ_GAIN_PP = 20.0


class EvaluationDataError(ValueError):
    """Raised when evaluation CSV rows contain impossible counts, duplicates, or bad schemas."""


def _parse_bool(raw: str, field_name: str, row_num: int) -> bool:
    cleaned = (raw or "").strip().lower()
    if cleaned in ("true", "1", "yes", "y"):
        return True
    if cleaned in ("false", "0", "no", "n"):
        return False
    raise EvaluationDataError(f"Row {row_num}: invalid boolean '{raw}' for '{field_name}'.")


def _parse_int(raw: str, field_name: str, row_num: int) -> int:
    try:
        val = int(str(raw).strip())
    except ValueError as exc:
        raise EvaluationDataError(f"Row {row_num}: invalid integer '{raw}' for '{field_name}'.") from exc
    return val


def _parse_float(raw: str, field_name: str, row_num: int) -> float:
    try:
        val = float(str(raw).strip())
    except ValueError as exc:
        raise EvaluationDataError(f"Row {row_num}: invalid number '{raw}' for '{field_name}'.") from exc
    if not math.isfinite(val):
        raise EvaluationDataError(f"Row {row_num}: non-finite value '{raw}' for '{field_name}'.")
    return val


def _parse_row(raw_row: dict[str, str], row_num: int) -> dict[str, Any]:
    participant = (raw_row.get("participant_code") or "").strip()
    if not participant:
        raise EvaluationDataError(f"Row {row_num}: missing anonymous 'participant_code'.")
    if "@" in participant:
        raise EvaluationDataError(f"Row {row_num}: do not store emails or names in 'participant_code'.")

    tool = (raw_row.get("tool") or "").strip().lower()
    if tool not in ALLOWED_TOOLS:
        raise EvaluationDataError(
            f"Row {row_num}: 'tool' must be 'baseline_pdf' or 'app' (got '{tool}'); never infer by row order."
        )

    order = (raw_row.get("order") or "").strip()
    form = (raw_row.get("form") or "").strip().upper()
    if form not in ("A", "B"):
        raise EvaluationDataError(f"Row {row_num}: 'form' must be 'A' or 'B' (got '{form}').")

    correct_el = _parse_int(raw_row.get("independent_correct_elements", ""), "independent_correct_elements", row_num)
    total_el = _parse_int(raw_row.get("required_elements_total", ""), "required_elements_total", row_num)
    if total_el <= 0:
        raise EvaluationDataError(f"Row {row_num}: 'required_elements_total' must be > 0.")
    if correct_el < 0 or correct_el > total_el:
        raise EvaluationDataError(
            f"Row {row_num}: impossible element count {correct_el}/{total_el}."
        )

    quiz_correct = _parse_int(raw_row.get("quiz_correct", ""), "quiz_correct", row_num)
    quiz_total = _parse_int(raw_row.get("quiz_total", ""), "quiz_total", row_num)
    if quiz_total != 10:
        raise EvaluationDataError(f"Row {row_num}: 'quiz_total' must be 10 (got {quiz_total}).")
    if quiz_correct < 0 or quiz_correct > quiz_total:
        raise EvaluationDataError(
            f"Row {row_num}: impossible quiz count {quiz_correct}/{quiz_total}."
        )

    completed = _parse_bool(raw_row.get("completed", ""), "completed", row_num)
    assistance = _parse_bool(raw_row.get("assistance_given", ""), "assistance_given", row_num)
    seconds_total = _parse_float(raw_row.get("seconds_total", ""), "seconds_total", row_num)
    if seconds_total < 0:
        raise EvaluationDataError(f"Row {row_num}: 'seconds_total' cannot be negative.")

    return {
        "participantCode": participant,
        "deviceClass": (raw_row.get("device_class") or "").strip(),
        "tool": tool,
        "order": order,
        "form": form,
        "independentCorrectElements": correct_el,
        "requiredElementsTotal": total_el,
        "accessRatePct": round((correct_el / total_el) * 100.0, 2),
        "quizCorrect": quiz_correct,
        "quizTotal": quiz_total,
        "quizPct": round((quiz_correct / quiz_total) * 100.0, 2),
        "completed": completed,
        "assistanceGiven": assistance,
        "secondsTotal": seconds_total,
    }


def evaluate_paired_csv_text(csv_text: str) -> dict[str, Any]:
    """Compute honest paired human-access metrics from anonymous CSV text (zero invented scores)."""
    reader = csv.DictReader(io.StringIO(csv_text or ""))
    if not reader.fieldnames:
        return _empty_evaluation_report()

    missing_cols = [col for col in REQUIRED_CSV_COLUMNS if col not in reader.fieldnames]
    if missing_cols:
        raise EvaluationDataError(f"CSV missing required column(s): {', '.join(missing_cols)}.")

    seen_pairs: set[tuple[str, str]] = set()
    by_participant: dict[str, dict[str, dict[str, Any]]] = {}

    for row_idx, raw_row in enumerate(reader, start=2):
        # Skip completely blank trailing lines cleanly.
        if not any((v or "").strip() for v in raw_row.values()):
            continue
        parsed = _parse_row(raw_row, row_idx)
        key = (parsed["participantCode"], parsed["tool"])
        if key in seen_pairs:
            raise EvaluationDataError(
                f"Row {row_idx}: duplicate entry for participant '{key[0]}' and tool '{key[1]}'."
            )
        seen_pairs.add(key)
        by_participant.setdefault(parsed["participantCode"], {})[parsed["tool"]] = parsed

    if not by_participant:
        return _empty_evaluation_report()

    complete_pairs: list[dict[str, Any]] = []
    incomplete_participants: list[str] = []
    incomparable_denominator_notes: list[str] = []
    quiz_gains_pp: list[float] = []
    app_access_rates: list[float] = []
    comparable_time_diffs: list[float] = []

    failed_baseline = 0
    failed_app = 0
    assistance_baseline = 0
    assistance_app = 0

    for code in sorted(by_participant):
        entry = by_participant[code]
        base = entry.get("baseline_pdf")
        app = entry.get("app")
        if base is not None:
            if not base["completed"]:
                failed_baseline += 1
            if base["assistanceGiven"]:
                assistance_baseline += 1
        if app is not None:
            if not app["completed"]:
                failed_app += 1
            if app["assistanceGiven"]:
                assistance_app += 1

        if base is None or app is None:
            incomplete_participants.append(code)
            continue

        # Percentage-point change: 5/10 -> 7/10 equals +20.0 pp (NOT +40% relative).
        quiz_gain_pp = round(app["quizPct"] - base["quizPct"], 2)
        access_change_pp = round(app["accessRatePct"] - base["accessRatePct"], 2)
        quiz_gains_pp.append(quiz_gain_pp)
        app_access_rates.append(app["accessRatePct"])

        same_denom = base["requiredElementsTotal"] == app["requiredElementsTotal"]
        if not same_denom:
            incomparable_denominator_notes.append(
                f"{code}: baseline denominator {base['requiredElementsTotal']} != app denominator {app['requiredElementsTotal']}"
            )

        time_diff_s: float | None = None
        if base["completed"] and app["completed"]:
            time_diff_s = round(app["secondsTotal"] - base["secondsTotal"], 2)
            comparable_time_diffs.append(time_diff_s)

        complete_pairs.append(
            {
                "participantCode": code,
                "deviceClass": app["deviceClass"] or base["deviceClass"],
                "order": app["order"] or base["order"],
                "baselineForm": base["form"],
                "appForm": app["form"],
                "baselineAccessRaw": f"{base['independentCorrectElements']}/{base['requiredElementsTotal']}",
                "appAccessRaw": f"{app['independentCorrectElements']}/{app['requiredElementsTotal']}",
                "baselineAccessPct": base["accessRatePct"],
                "appAccessPct": app["accessRatePct"],
                "accessChangePp": access_change_pp,
                "denominatorsMatch": same_denom,
                "baselineQuizRaw": f"{base['quizCorrect']}/10",
                "appQuizRaw": f"{app['quizCorrect']}/10",
                "quizGainPp": quiz_gain_pp,
                "baselineCompleted": base["completed"],
                "appCompleted": app["completed"],
                "baselineAssistance": base["assistanceGiven"],
                "appAssistance": app["assistanceGiven"],
                "pairedTimeDiffSeconds": time_diff_s,
            }
        )

    mean_quiz_gain_pp = round(statistics.fmean(quiz_gains_pp), 2) if quiz_gains_pp else None
    mean_app_access_pct = round(statistics.fmean(app_access_rates), 2) if app_access_rates else None
    median_time_diff_s = (
        round(statistics.median(comparable_time_diffs), 2) if comparable_time_diffs else None
    )

    return {
        "status": "ok" if complete_pairs else "incomplete_only",
        "summaryLabel": (
            f"{len(complete_pairs)} complete paired participant(s)"
            if complete_pairs
            else "No complete paired participant results yet"
        ),
        "completePairCount": len(complete_pairs),
        "incompleteParticipants": incomplete_participants,
        "incomparableDenominatorNotes": incomparable_denominator_notes,
        "pairedRows": complete_pairs,
        "meanAppAccessPct": mean_app_access_pct,
        "meanPairedQuizGainPp": mean_quiz_gain_pp,
        "medianPairedTimeDiffSeconds": median_time_diff_s,
        "comparableCompletedTimePairs": len(comparable_time_diffs),
        "failedTasksBaseline": failed_baseline,
        "failedTasksApp": failed_app,
        "assistanceBaseline": assistance_baseline,
        "assistanceApp": assistance_app,
        "targetsOnly": {
            "appIndependentAccessTargetPct": TARGET_APP_ACCESS_PCT,
            "meanPairedQuizGainTargetPp": TARGET_QUIZ_GAIN_PP,
            "note": "Targets only — never interpret speed gains at the expense of accuracy.",
        },
        "limitations": [
            "Report sample size and raw paired counts alongside every percentage-point summary.",
            "Do not treat blindfolded teammates as evidence for visually impaired learners.",
            "Keep human access results strictly separate from AI draft accuracy comparisons.",
        ],
    }


def evaluate_paired_csv_file(csv_path: Path) -> dict[str, Any]:
    """Read a private local CSV file (outside public/dist trees) and analyze paired metrics."""
    if not csv_path.is_file():
        return _empty_evaluation_report()
    return evaluate_paired_csv_text(csv_path.read_text(encoding="utf-8"))


def _empty_evaluation_report() -> dict[str, Any]:
    return {
        "status": "empty",
        "summaryLabel": "No participant results yet",
        "completePairCount": 0,
        "incompleteParticipants": [],
        "incomparableDenominatorNotes": [],
        "pairedRows": [],
        "meanAppAccessPct": None,
        "meanPairedQuizGainPp": None,
        "medianPairedTimeDiffSeconds": None,
        "comparableCompletedTimePairs": 0,
        "failedTasksBaseline": 0,
        "failedTasksApp": 0,
        "assistanceBaseline": 0,
        "assistanceApp": 0,
        "targetsOnly": {
            "appIndependentAccessTargetPct": TARGET_APP_ACCESS_PCT,
            "meanPairedQuizGainTargetPp": TARGET_QUIZ_GAIN_PP,
            "note": "Targets only — zero participant results recorded.",
        },
        "limitations": [
            "No participant results yet.",
            "Do not invent scores or treat blindfolded teammates as evidence for visually impaired learners.",
        ],
    }


def _canonical_edges(edges: list[tuple[str, str]]) -> set[frozenset[str]]:
    return {frozenset((a.strip(), b.strip())) for a, b in edges if a.strip() and b.strip() and a != b}


def evaluate_model_vs_educator_reference(
    reference_part_ids: list[str],
    reference_edges: list[tuple[str, str]],
    candidate_part_ids: list[str],
    candidate_edges: list[tuple[str, str]],
    stage_label: str = "before_edits",
) -> dict[str, Any]:
    """Compare draft/edited labels and connections against educator references (separate from human access)."""
    ref_parts = {p.strip() for p in reference_part_ids if p.strip()}
    cand_parts = {p.strip() for p in candidate_part_ids if p.strip()}
    ref_edge_set = _canonical_edges(reference_edges)
    cand_edge_set = _canonical_edges(candidate_edges)

    matched_parts = sorted(ref_parts & cand_parts)
    false_parts = sorted(cand_parts - ref_parts)
    missed_parts = sorted(ref_parts - cand_parts)

    matched_edges = [sorted(edge) for edge in sorted(ref_edge_set & cand_edge_set, key=lambda e: sorted(e))]
    false_edges = [sorted(edge) for edge in sorted(cand_edge_set - ref_edge_set, key=lambda e: sorted(e))]
    missed_edges = [sorted(edge) for edge in sorted(ref_edge_set - cand_edge_set, key=lambda e: sorted(e))]

    return {
        "metricType": "model_accuracy_vs_educator_reference",
        "stageLabel": stage_label,
        "referencePartCount": len(ref_parts),
        "matchedParts": matched_parts,
        "falseParts": false_parts,
        "missedParts": missed_parts,
        "referenceEdgeCount": len(ref_edge_set),
        "matchedEdges": matched_edges,
        "falseRelationships": false_edges,
        "missedRelationships": missed_edges,
        "note": "Model accuracy against educator references is reported separately from human participant access.",
    }
