"""Pytest regression suite for SparshSTEM API endpoints and lesson pack validation."""

from __future__ import annotations

import copy
import json
import struct
import zlib
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from ai import (
    OLLAMA_CHAT_URL,
    InvalidAIOutputError,
    MissingModelError,
    ModelTimeoutError,
    OllamaRequestError,
    OversizedOutputError,
    UnsupportedModelError,
    analyze_diagram_png,
    detect_constant_response,
    main as ai_cli_main,
    read_png_dimensions,
)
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


def _make_solid_png(width: int, height: int, rgb: tuple[int, int, int]) -> bytes:
    """Create a tiny valid PNG entirely in memory for unit tests."""
    def chunk(kind: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(kind + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", crc)

    raw_rows = b"".join(b"\x00" + bytes(rgb) * width for _ in range(height))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw_rows)) + chunk(b"IEND", b"")


def _sample_ai_content(label: str = "Electric cell") -> dict:
    return {
        "parts": [
            {"id": "cell_1", "label": label, "kind": "cell", "box": [0.1, 0.1, 0.2, 0.2]},
            {"id": "bulb_1", "label": "Bulb", "kind": "bulb", "box": [0.6, 0.6, 0.2, 0.2]},
        ],
        "links": [
            {"id": "wire_1", "fromId": "cell_1", "toId": "bulb_1", "description": "wire"}
        ],
        "uncertainObservations": ["Switch state unclear in cropped test fixture."],
    }


def test_read_png_dimensions_and_rejects_non_png() -> None:
    assert read_png_dimensions(_make_solid_png(64, 48, (255, 255, 255))) == (64, 48)
    with pytest.raises(ValueError, match="not a valid PNG"):
        read_png_dimensions(b"not a png")


def test_ai_posts_expected_loopback_payload_and_hides_thinking() -> None:
    seen_requests: list[httpx.Request] = []
    content_obj = _sample_ai_content()

    def handler(request: httpx.Request) -> httpx.Response:
        seen_requests.append(request)
        return httpx.Response(
            200,
            json={
                "message": {
                    "role": "assistant",
                    "thinking": "secret chain of thought should never leak",
                    "content": json.dumps(content_obj),
                }
            },
        )

    result = analyze_diagram_png(
        _make_solid_png(64, 48, (255, 255, 255)),
        model_tag="qwen3-vl:2b",
        transport=httpx.MockTransport(handler),
    )

    assert len(seen_requests) == 1
    req = seen_requests[0]
    assert str(req.url) == OLLAMA_CHAT_URL
    body = json.loads(req.content.decode("utf-8"))
    assert body["model"] == "qwen3-vl:2b"
    assert body["stream"] is False
    assert body["think"] is False
    assert body["options"]["temperature"] == 0.1
    assert "properties" in body["format"]
    assert "provenance" not in body["format"]["properties"]
    assert not body["messages"][1]["images"][0].startswith("data:")

    assert result.provenance == "live_ai_draft"
    assert result.inputWidth == 64
    assert result.inputHeight == 48
    assert result.schemaValid is True
    assert result.graphErrors == []
    assert "secret chain of thought" not in result.model_dump_json()


def test_ai_error_paths_and_constant_response_detection() -> None:
    png_a = _make_solid_png(64, 48, (255, 255, 255))
    png_b = _make_solid_png(96, 64, (10, 20, 30))

    with pytest.raises(UnsupportedModelError):
        analyze_diagram_png(png_a, model_tag="remote-cloud:latest")

    missing = httpx.MockTransport(lambda req: httpx.Response(404, json={"error": "model not found"}))
    with pytest.raises(MissingModelError):
        analyze_diagram_png(png_a, transport=missing)

    failing = httpx.MockTransport(lambda req: httpx.Response(500, text="server error"))
    with pytest.raises(OllamaRequestError):
        analyze_diagram_png(png_a, transport=failing)

    def raise_timeout(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=req)

    with pytest.raises(ModelTimeoutError):
        analyze_diagram_png(png_a, transport=httpx.MockTransport(raise_timeout))

    oversized = httpx.MockTransport(
        lambda req: httpx.Response(200, json={"message": {"content": "x" * 200}})
    )
    with pytest.raises(OversizedOutputError):
        analyze_diagram_png(png_a, max_output_bytes=120, transport=oversized)

    invalid_json = httpx.MockTransport(
        lambda req: httpx.Response(200, json={"message": {"content": "{bad json"}})
    )
    with pytest.raises(InvalidAIOutputError):
        analyze_diagram_png(png_a, transport=invalid_json)

    self_approved = _sample_ai_content()
    self_approved["provenance"] = "reviewed_pack"
    bad_schema = httpx.MockTransport(
        lambda req: httpx.Response(200, json={"message": {"content": json.dumps(self_approved)}})
    )
    with pytest.raises(InvalidAIOutputError):
        analyze_diagram_png(png_a, transport=bad_schema)

    same_transport = httpx.MockTransport(
        lambda req: httpx.Response(200, json={"message": {"content": json.dumps(_sample_ai_content("Same"))}})
    )
    res_a = analyze_diagram_png(png_a, transport=same_transport)
    res_b = analyze_diagram_png(png_b, transport=same_transport)
    assert detect_constant_response(res_a, res_b) is True

    diff_transport = httpx.MockTransport(
        lambda req: httpx.Response(200, json={"message": {"content": json.dumps(_sample_ai_content("Different"))}})
    )
    res_c = analyze_diagram_png(png_b, transport=diff_transport)
    assert detect_constant_response(res_a, res_c) is False


def test_ai_cli_blocks_without_opt_in_flag(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    sample_png = tmp_path / "diag.png"
    sample_png.write_bytes(_make_solid_png(32, 32, (255, 255, 255)))
    exit_code = ai_cli_main(["--image", str(sample_png)])
    assert exit_code == 2
    assert "opt-in" in capsys.readouterr().err
