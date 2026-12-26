"""Pytest regression suite for SparshSTEM API endpoints and lesson pack validation."""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from checks import check_diagram_dict
from main import SAMPLE_PACK_PATH, create_app, load_lesson_packs
from models import LessonPack

client = TestClient(create_app())


def _read_sample_dict() -> dict:
    return json.loads(SAMPLE_PACK_PATH.read_text(encoding="utf-8"))


def test_health_endpoint_returns_ok_and_pack_count() -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "packCount": 1}


def test_list_packs_returns_original_demo_summary() -> None:
    response = client.get("/api/packs")
    assert response.status_code == 200
    packs = response.json()
    assert len(packs) == 1
    assert packs[0]["id"] == "vidyut-demo-simple-circuit"
    assert packs[0]["provenance"] == "original_demo"
    assert packs[0]["partCount"] == 4


def test_get_known_pack_matches_single_loop_demo_contract() -> None:
    response = client.get("/api/packs/vidyut-demo-simple-circuit")
    assert response.status_code == 200
    pack = response.json()

    assert pack["schemaVersion"] == "1.0"
    assert pack["version"] == "0.1.0"
    assert pack["provenance"] == "original_demo"
    assert pack["graph"] is None
    assert pack["equation"] is None
    assert pack["practice"] is None
    assert pack["evidence"] is None
    assert pack["assets"] is None

    diagram = pack["diagram"]
    parts_by_id = {part["id"]: part for part in diagram["parts"]}
    links = diagram["links"]
    traversal = diagram["traversal"]

    # Confirm the exact four components and four wires of the single-loop circuit.
    assert set(parts_by_id.keys()) == {"cell_1", "key_1", "bulb_1", "ammeter_1"}
    assert len(links) == 4
    assert "एमीटर विद्युत धारा मापता है" in parts_by_id["ammeter_1"]["explanationHi"]

    # Every link endpoint must exist, and each part has degree 2 (single closed loop).
    degree = {part_id: 0 for part_id in parts_by_id}
    adjacency = {part_id: set() for part_id in parts_by_id}
    for link in links:
        assert link["fromId"] in parts_by_id
        assert link["toId"] in parts_by_id
        degree[link["fromId"]] += 1
        degree[link["toId"]] += 1
        adjacency[link["fromId"]].add(link["toId"])
        adjacency[link["toId"]].add(link["fromId"])

    assert all(count == 2 for count in degree.values())
    # No short circuit across the cell: its only path to the other side passes through bulb_1.
    assert adjacency["cell_1"] == {"key_1", "ammeter_1"}
    assert adjacency["bulb_1"] == {"key_1", "ammeter_1"}
    assert traversal == ["cell_1", "key_1", "bulb_1", "ammeter_1"]


def test_get_missing_pack_returns_404() -> None:
    response = client.get("/api/packs/does-not-exist")
    assert response.status_code == 404
    assert "does-not-exist" in response.json()["detail"]


def test_validator_rejects_broken_link_reference() -> None:
    bad_pack = copy.deepcopy(_read_sample_dict())
    bad_pack["diagram"]["links"][0]["toId"] = "missing_part"

    with pytest.raises(ValidationError, match="unknown part ID"):
        LessonPack.model_validate(bad_pack)


def test_validator_rejects_duplicate_undirected_link() -> None:
    bad_pack = copy.deepcopy(_read_sample_dict())
    bad_pack["diagram"]["links"].append(
        {
            "id": "wire_dup",
            "fromId": "key_1",
            "toId": "cell_1",
            "labelHi": "दोहरा तार",
        }
    )

    with pytest.raises(ValidationError, match="Duplicate undirected link"):
        LessonPack.model_validate(bad_pack)


def test_validator_rejects_box_outside_unit_canvas() -> None:
    bad_pack = copy.deepcopy(_read_sample_dict())
    bad_pack["diagram"]["parts"][0]["box"] = [0.8, 0.2, 0.3, 0.2]

    with pytest.raises(ValidationError, match="inside the normalized"):
        LessonPack.model_validate(bad_pack)


def test_validator_rejects_traversal_step_without_link() -> None:
    bad_pack = copy.deepcopy(_read_sample_dict())
    # cell_1 and bulb_1 are opposite corners with no direct wire link.
    bad_pack["diagram"]["traversal"] = ["cell_1", "bulb_1", "key_1", "ammeter_1"]

    with pytest.raises(ValidationError, match="has no matching link"):
        LessonPack.model_validate(bad_pack)


def test_load_lesson_packs_rejects_malformed_fixture_file(tmp_path: Path) -> None:
    broken_file = tmp_path / "broken.json"
    bad_pack = copy.deepcopy(_read_sample_dict())
    bad_pack["unexpectedField"] = "should fail"
    broken_file.write_text(json.dumps(bad_pack), encoding="utf-8")

    with pytest.raises(ValidationError):
        load_lesson_packs([broken_file])


def test_checks_rejects_missing_id_self_link_nonfinite_and_localized_id() -> None:
    bad_diagram = copy.deepcopy(_read_sample_dict()["diagram"])
    bad_diagram["parts"][0]["id"] = ""
    bad_diagram["parts"][1]["box"] = [float("nan"), 0.14, 0.3, 0.2]
    bad_diagram["parts"][2]["id"] = "बल्ब_1"
    bad_diagram["links"].append(
        {"id": "wire_self", "fromId": "ammeter_1", "toId": "ammeter_1", "labelHi": "स्वयं"}
    )

    errors = check_diagram_dict(bad_diagram)
    joined = " | ".join(errors)
    assert "Invalid or missing part ID" in joined
    assert "finite numbers" in joined
    assert "cannot connect 'ammeter_1' to itself" in joined


def test_checks_accepts_reordered_parts_without_changing_traversal() -> None:
    reordered = copy.deepcopy(_read_sample_dict()["diagram"])
    reordered["parts"] = list(reversed(reordered["parts"]))

    assert check_diagram_dict(reordered) == []
    pack_data = copy.deepcopy(_read_sample_dict())
    pack_data["diagram"] = reordered
    validated = LessonPack.model_validate(pack_data)
    assert validated.diagram.traversal == ["cell_1", "key_1", "bulb_1", "ammeter_1"]


def test_checks_flags_unknown_node_out_of_bounds_and_broken_link() -> None:
    broken = copy.deepcopy(_read_sample_dict()["diagram"])
    broken["parts"][0]["box"] = [-0.1, 0.14, 0.3, 0.2]
    broken["links"][1]["toId"] = "ghost_node"
    errors = check_diagram_dict(broken)
    joined = " | ".join(errors)
    assert "stay within [0, 1]" in joined
    assert "unknown part ID" in joined
    assert "has no matching link" in joined
