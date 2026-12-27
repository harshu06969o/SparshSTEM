"""Approved Hindi audio import, optional Sarvam Bulbul TTS, dry-run estimator, and staging checks."""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import re
import time
import unicodedata
from typing import Any, Literal

import httpx

from checks import is_stable_id

# Verified against official Sarvam AI REST docs (2026-12-26):
# Endpoint uses `language_code` (not legacy `target_language_code`) and returns `audios: [base64]`.
SARVAM_TTS_URL = "https://api.sarvam.ai/text-to-speech"
SUPPORTED_HINDI_LANGUAGE = "hi-IN"
DEFAULT_SARVAM_MODEL = "bulbul:v3"
DEFAULT_SARVAM_SPEAKER = "shubh"
DEFAULT_AUDIO_CODEC = "wav"
MAX_SARVAM_TEXT_CHARS = 2_500
MAX_AUDIO_BYTES = 8 * 1024 * 1024
MIN_AUDIO_BYTES = 16
MAX_SYNTH_RETRIES = 2
DEFAULT_TTS_TIMEOUT_SECONDS = 30.0
AUDIO_STAGING_SUBDIR = "audio_staging"

# Approximate published pay-as-you-go INR list rates per 1,000 characters (checked 2026-12-26).
# Always verify live billing rates on the Sarvam dashboard before approving paid synthesis.
APPROX_INR_PER_1K_CHARS: dict[str, float] = {
    "bulbul:v3": 3.00,
    "bulbul:v4-flash": 2.00,
}

COMPATIBLE_SPEAKERS: dict[str, frozenset[str]] = {
    "bulbul:v3": frozenset({"shubh", "ritu", "simran", "aditya", "rahul", "rohan"}),
    "bulbul:v4-flash": frozenset({"shubh_hi_conv", "shubh_enhi_ads", "simran_hi_conv"}),
}

CODEC_MIME_TYPES: dict[str, str] = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
    "aac": "audio/aac",
}

MIME_TO_EXT: dict[str, str] = {
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/mpeg": ".mp3",
    "audio/ogg": ".ogg",
    "audio/flac": ".flac",
    "audio/aac": ".aac",
}

TECHNICAL_TERM_RE = re.compile(
    r"(?:विभवांतर|एमीटर|वोल्टमीटर|प्रतिरोध|श्रेणीक्रम|समांतर|कुंजी|विद्युत|एम्पियर|वोल्ट|ओम|वाट|जूल|कूलॉम|"
    r"Ω|kWh|m/s|\d+\.\d+|\d+\s*\^\s*[-+]?\d+|\b[RIVPW]\s*=\s*\d+|\b[A-Za-z]{2,}\b)"
)

AudioSourceType = Literal["human_recording", "sarvam_bulbul"]


class SpeechError(RuntimeError):
    """Base error for Hindi audio import or optional Sarvam synthesis."""


class SpeechConfigError(SpeechError):
    """Raised when model, speaker, codec, language, or explicit billing confirmation is invalid."""


class SpeechAuthError(SpeechError):
    """Raised when SARVAM_API_KEY is missing or rejected (401/403)."""


class SpeechQuotaError(SpeechError):
    """Raised when Sarvam prepaid credits are exhausted (402)."""


class SpeechNetworkError(SpeechError):
    """Raised when Sarvam cannot be reached or times out after capped retries."""


class SpeechValidationError(SpeechError):
    """Raised when imported or returned audio bytes fail format, size, or schema checks."""


def normalize_spoken_text(text: str) -> str:
    """Normalize Unicode and collapse whitespace for stable hash and deduplication checks."""
    normalized = unicodedata.normalize("NFC", text or "")
    return re.sub(r"\s+", " ", normalized).strip()


def hash_spoken_text(text: str) -> str:
    return hashlib.sha256(normalize_spoken_text(text).encode("utf-8")).hexdigest()


def build_speech_dedup_key(
    text: str,
    voice: str,
    language_code: str,
    model: str,
    codec: str,
    pack_version: str,
) -> str:
    """Deduplicate synthesis requests across retries and republishes."""
    canonical = {
        "textHash": hash_spoken_text(text),
        "voice": voice.strip().lower(),
        "languageCode": language_code.strip(),
        "model": model.strip(),
        "codec": codec.strip().lower(),
        "packVersion": pack_version.strip(),
    }
    raw = json.dumps(canonical, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def detect_technical_words_and_units(text: str) -> list[str]:
    """Extract technical physics terms, symbols, decimals, and English words for pronunciation QA."""
    found: list[str] = []
    seen: set[str] = set()
    for match in TECHNICAL_TERM_RE.findall(text or ""):
        token = match.strip()
        if token and token not in seen:
            seen.add(token)
            found.append(token)
    return found[:30]


def validate_sarvam_params(
    language_code: str,
    model: str,
    speaker: str,
    codec: str,
) -> tuple[str, str, str, str]:
    clean_lang = language_code.strip()
    clean_model = model.strip()
    clean_speaker = speaker.strip().lower()
    clean_codec = codec.strip().lower()

    if clean_lang != SUPPORTED_HINDI_LANGUAGE:
        raise SpeechConfigError(
            f"Only '{SUPPORTED_HINDI_LANGUAGE}' is enabled for Hindi narration in this step."
        )
    if clean_model not in COMPATIBLE_SPEAKERS:
        allowed = ", ".join(sorted(COMPATIBLE_SPEAKERS))
        raise SpeechConfigError(f"Unsupported Sarvam model '{clean_model}'. Allowed: {allowed}.")
    if clean_speaker not in COMPATIBLE_SPEAKERS[clean_model]:
        allowed_sp = ", ".join(sorted(COMPATIBLE_SPEAKERS[clean_model]))
        raise SpeechConfigError(
            f"Speaker '{clean_speaker}' is not compatible with '{clean_model}'. Allowed: {allowed_sp}."
        )
    if clean_codec not in CODEC_MIME_TYPES:
        allowed_c = ", ".join(sorted(CODEC_MIME_TYPES))
        raise SpeechConfigError(f"Unsupported audio codec '{clean_codec}'. Allowed: {allowed_c}.")
    return (clean_lang, clean_model, clean_speaker, clean_codec)


def validate_audio_bytes(data: bytes, mime_type: str) -> tuple[str, str]:
    """Verify non-empty bounded audio payload and real container magic bytes."""
    norm_mime = mime_type.strip().lower().split(";")[0]
    if norm_mime == "audio/x-wav":
        norm_mime = "audio/wav"
    if norm_mime not in MIME_TO_EXT:
        raise SpeechValidationError(f"Unsupported audio MIME type '{norm_mime}'.")
    if len(data) < MIN_AUDIO_BYTES:
        raise SpeechValidationError("Audio payload is empty or too short to be valid.")
    if len(data) > MAX_AUDIO_BYTES:
        raise SpeechValidationError(f"Audio payload exceeds the {MAX_AUDIO_BYTES // (1024 * 1024)} MiB limit.")

    if norm_mime == "audio/wav":
        if not (data.startswith(b"RIFF") and data[8:12] == b"WAVE"):
            raise SpeechValidationError("Invalid WAV bytes: missing RIFF/WAVE header.")
    elif norm_mime == "audio/mpeg":
        is_id3 = data.startswith(b"ID3")
        is_sync = data[0] == 0xFF and (data[1] & 0xE0) == 0xE0
        if not (is_id3 or is_sync):
            raise SpeechValidationError("Invalid MP3 bytes: missing ID3/frame sync header.")
    elif norm_mime == "audio/ogg":
        if not data.startswith(b"OggS"):
            raise SpeechValidationError("Invalid OGG bytes: missing OggS header.")
    elif norm_mime == "audio/flac":
        if not data.startswith(b"fLaC"):
            raise SpeechValidationError("Invalid FLAC bytes: missing fLaC header.")
    elif norm_mime == "audio/aac":
        if not (data[0] == 0xFF and (data[1] & 0xF0) == 0xF0):
            raise SpeechValidationError("Invalid AAC bytes: missing ADTS sync header.")

    return norm_mime, MIME_TO_EXT[norm_mime]


def extract_review_audio_targets(
    content: dict[str, Any],
    pack_version: str = "draft",
) -> list[dict[str, Any]]:
    """Build stable-ID audio clip targets from review/lesson content across all available sections."""
    targets: list[dict[str, Any]] = []
    overview = normalize_spoken_text(str(content.get("overviewHi") or ""))
    if overview:
        targets.append(
            _make_target("overview", "overview", overview, essential=True, pack_version=pack_version)
        )

    parts = content.get("parts") or []
    connections = content.get("connections") or content.get("links") or []
    for part in parts:
        pid = str(part.get("id") or "").strip()
        if not is_stable_id(pid):
            continue
        name_hi = str(part.get("nameHi") or "").strip()
        purpose_hi = str(part.get("inferredPurposeHi") or part.get("explanationHi") or "").strip()
        # Include connected wire descriptions in the part clip so direction hints match learner UI.
        neighbor_hints = [
            str(c.get("descriptionHi") or c.get("labelHi") or "").strip()
            for c in connections
            if c.get("fromId") == pid or c.get("toId") == pid
        ]
        phrase = normalize_spoken_text(
            f"{name_hi}। {purpose_hi} {' '.join(h for h in neighbor_hints if h)}"
        )
        if phrase:
            targets.append(
                _make_target(f"part_{pid}", "component", phrase, essential=True, pack_version=pack_version)
            )

    for conn in connections:
        cid = str(conn.get("id") or "").strip()
        desc = normalize_spoken_text(str(conn.get("descriptionHi") or conn.get("labelHi") or ""))
        if is_stable_id(cid) and desc:
            targets.append(
                _make_target(f"dir_{cid}", "direction", desc, essential=False, pack_version=pack_version)
            )

    equation = content.get("equation")
    if isinstance(equation, dict):
        eq_text = normalize_spoken_text(str(equation.get("spokenHi") or ""))
        if eq_text:
            targets.append(
                _make_target("equation", "equation", eq_text, essential=True, pack_version=pack_version)
            )
        # Emit per-node reviewable Hindi clip targets when a structured expression tree is present.
        tree = equation.get("tree")
        if isinstance(tree, dict):
            seen_eq_ids: set[str] = set()
            for node in _iter_math_tree_nodes(tree):
                nid = str(node.get("id") or "").strip()
                n_text = normalize_spoken_text(str(node.get("spokenHi") or ""))
                if is_stable_id(nid) and nid not in seen_eq_ids and n_text:
                    seen_eq_ids.add(nid)
                    targets.append(
                        _make_target(
                            f"eq_{nid}",
                            "equation_term",
                            n_text,
                            essential=False,
                            pack_version=pack_version,
                        )
                    )

    graph = content.get("graph")
    if isinstance(graph, dict):
        x_unit = graph.get("xUnitEn") or graph.get("xUnitHi") or ""
        y_unit = graph.get("yUnitEn") or graph.get("yUnitHi") or ""
        summary = str(graph.get("summaryHi") or "").strip()
        g_text = normalize_spoken_text(
            f"{graph.get('titleHi', '')}। क्षैतिज अक्ष: {graph.get('xLabelHi', '')} {x_unit}, "
            f"ऊर्ध्वाधर अक्ष: {graph.get('yLabelHi', '')} {y_unit}। {summary}"
        )
        if g_text:
            targets.append(
                _make_target("graph", "graph", g_text, essential=True, pack_version=pack_version)
            )

    practice_items = content.get("practice")
    if isinstance(practice_items, list):
        for item in practice_items:
            qid = str(item.get("id") or "").strip()
            prompt = str(item.get("promptHi") or item.get("questionHi") or "").strip()
            explanation = str(item.get("explanationHi") or item.get("answerHi") or "").strip()
            q_text = normalize_spoken_text(f"{prompt} {explanation}")
            if is_stable_id(qid) and q_text:
                targets.append(
                    _make_target(f"practice_{qid}", "practice", q_text, essential=True, pack_version=pack_version)
                )
            hint = normalize_spoken_text(str(item.get("hintHi") or ""))
            if is_stable_id(qid) and hint:
                targets.append(
                    _make_target(
                        f"practice_hint_{qid}",
                        "practice_hint",
                        hint,
                        essential=False,
                        pack_version=pack_version,
                    )
                )

    return targets


def _iter_math_tree_nodes(root: dict[str, Any], max_depth: int = 8) -> list[dict[str, Any]]:
    collected: list[dict[str, Any]] = []
    stack: list[tuple[dict[str, Any], int]] = [(root, 1)]
    while stack:
        node, depth = stack.pop()
        if not isinstance(node, dict) or depth > max_depth:
            continue
        collected.append(node)
        for key in ("subscript", "exponent", "base", "denominator", "numerator", "right", "left"):
            child = node.get(key)
            if isinstance(child, dict):
                stack.append((child, depth + 1))
    return collected


def _make_target(
    clip_id: str,
    section: str,
    text: str,
    essential: bool,
    pack_version: str,
) -> dict[str, Any]:
    return {
        "clipId": clip_id,
        "section": section,
        "text": text,
        "textHash": hash_spoken_text(text),
        "charCount": len(text),
        "essential": essential,
        "packVersion": pack_version,
        "technicalTerms": detect_technical_words_and_units(text),
    }


def compute_audio_coverage(
    targets: list[dict[str, Any]],
    available_clip_hashes: dict[str, str],
    source_types: list[str],
) -> dict[str, Any]:
    """Never report complete offline narration unless every essential clip matches current text."""
    essential_ids = [t["clipId"] for t in targets if t.get("essential")]
    available_essential = [
        t["clipId"]
        for t in targets
        if t.get("essential") and available_clip_hashes.get(t["clipId"]) == t["textHash"]
    ]
    missing_essential = [cid for cid in essential_ids if cid not in available_essential]
    unique_sources = sorted(set(source_types))
    if not unique_sources:
        summary = "none"
    elif len(unique_sources) == 1:
        summary = unique_sources[0]
    else:
        summary = "mixed"
    return {
        "essentialClipIds": essential_ids,
        "availableEssentialClipIds": available_essential,
        "missingEssentialClipIds": missing_essential,
        "completeOfflineNarration": len(essential_ids) > 0 and len(missing_essential) == 0,
        "sourceSummary": summary,
    }


def build_speech_dry_run(
    targets: list[dict[str, Any]],
    existing_dedup_keys: set[str],
    model: str = DEFAULT_SARVAM_MODEL,
    speaker: str = DEFAULT_SARVAM_SPEAKER,
    language_code: str = SUPPORTED_HINDI_LANGUAGE,
    codec: str = DEFAULT_AUDIO_CODEC,
) -> dict[str, Any]:
    """Estimate character usage and deduplicated calls before any billable synthesis."""
    lang, verified_model, verified_speaker, verified_codec = validate_sarvam_params(
        language_code, model, speaker, codec
    )
    items: list[dict[str, Any]] = []
    chars_to_bill = 0
    billable_calls = 0
    dedup_seen_in_batch: set[str] = set()

    for target in targets:
        dedup_key = build_speech_dedup_key(
            text=target["text"],
            voice=verified_speaker,
            language_code=lang,
            model=verified_model,
            codec=verified_codec,
            pack_version=target.get("packVersion", "draft"),
        )
        already_have = dedup_key in existing_dedup_keys or dedup_key in dedup_seen_in_batch
        over_limit = target["charCount"] > MAX_SARVAM_TEXT_CHARS
        will_call = (not already_have) and (not over_limit)
        if will_call:
            chars_to_bill += target["charCount"]
            billable_calls += 1
            dedup_seen_in_batch.add(dedup_key)
        items.append(
            {
                "clipId": target["clipId"],
                "section": target["section"],
                "essential": target["essential"],
                "charCount": target["charCount"],
                "textHash": target["textHash"],
                "dedupKey": dedup_key,
                "alreadyStaged": dedup_key in existing_dedup_keys,
                "willCallProvider": will_call,
                "overCharLimit": over_limit,
                "technicalTerms": target["technicalTerms"],
            }
        )

    rate = APPROX_INR_PER_1K_CHARS[verified_model]
    est_inr = round((chars_to_bill / 1000.0) * rate, 4)
    return {
        "model": verified_model,
        "speaker": verified_speaker,
        "languageCode": lang,
        "codec": verified_codec,
        "totalClips": len(items),
        "billableCallsRequired": billable_calls,
        "charactersToBill": chars_to_bill,
        "estimatedCostInr": est_inr,
        "rateNote": (
            f"Approximate published pay-as-you-go list rate: INR {rate:.2f} / 1,000 chars "
            "(verify live rates & terms on Sarvam dashboard before approving any billable call)."
        ),
        "privacyNote": "Only reviewed educational Hindi text is sent — never student text, recordings, or identifiers.",
        "items": items,
    }


def synthesize_with_sarvam(
    text: str,
    model: str = DEFAULT_SARVAM_MODEL,
    speaker: str = DEFAULT_SARVAM_SPEAKER,
    language_code: str = SUPPORTED_HINDI_LANGUAGE,
    codec: str = DEFAULT_AUDIO_CODEC,
    api_key: str | None = None,
    confirm_billable: bool = False,
    timeout_seconds: float = DEFAULT_TTS_TIMEOUT_SECONDS,
    max_retries: int = MAX_SYNTH_RETRIES,
    transport: httpx.BaseTransport | None = None,
) -> dict[str, Any]:
    """Call Sarvam Bulbul REST API only when explicitly confirmed with a backend API key."""
    if not confirm_billable:
        raise SpeechConfigError(
            "Billable Sarvam synthesis requires explicit confirmBillable=True approval."
        )
    secret_key = (os.environ.get("SARVAM_API_KEY", "") if api_key is None else api_key).strip()
    if not secret_key:
        raise SpeechAuthError(
            "SARVAM_API_KEY is not configured on the backend. Import human recordings instead."
        )

    clean_text = normalize_spoken_text(text)
    if not clean_text:
        raise SpeechValidationError("Cannot synthesize empty text.")
    if len(clean_text) > MAX_SARVAM_TEXT_CHARS:
        raise SpeechValidationError(
            f"Text length ({len(clean_text)}) exceeds Sarvam REST limit of {MAX_SARVAM_TEXT_CHARS} characters."
        )

    lang, verified_model, verified_speaker, verified_codec = validate_sarvam_params(
        language_code, model, speaker, codec
    )
    payload = {
        "text": clean_text,
        "language_code": lang,
        "model": verified_model,
        "speaker": verified_speaker,
        "output_audio_codec": verified_codec,
    }
    headers = {
        "api-subscription-key": secret_key,
        "Content-Type": "application/json",
    }

    attempts = max(1, min(int(max_retries) + 1, 3))
    last_error = ""
    response: httpx.Response | None = None
    for attempt in range(attempts):
        try:
            with httpx.Client(timeout=timeout_seconds, transport=transport) as client:
                response = client.post(SARVAM_TTS_URL, json=payload, headers=headers)
        except httpx.TimeoutException as exc:
            last_error = f"Sarvam TTS timed out after {timeout_seconds:.0f}s."
            if attempt + 1 < attempts:
                time.sleep(0.05)
                continue
            raise SpeechNetworkError(last_error) from exc
        except httpx.HTTPError as exc:
            last_error = f"Could not reach Sarvam TTS: {exc}"
            if attempt + 1 < attempts:
                time.sleep(0.05)
                continue
            raise SpeechNetworkError(last_error) from exc

        if response.status_code in (401, 403):
            raise SpeechAuthError(f"Sarvam rejected API credentials (HTTP {response.status_code}).")
        if response.status_code == 402:
            raise SpeechQuotaError("Sarvam account has insufficient credits (HTTP 402).")
        if response.status_code == 429 or response.status_code >= 500:
            last_error = f"Sarvam temporary error (HTTP {response.status_code})."
            if attempt + 1 < attempts:
                time.sleep(0.05)
                continue
            raise SpeechNetworkError(last_error)
        if response.status_code >= 400:
            raise SpeechValidationError(
                f"Sarvam rejected request (HTTP {response.status_code}): {response.text[:200]}"
            )
        break

    assert response is not None
    try:
        body = response.json()
    except ValueError as exc:
        raise SpeechValidationError("Sarvam response was not valid JSON.") from exc

    audios = body.get("audios") if isinstance(body, dict) else None
    if not isinstance(audios, list) or not audios or not isinstance(audios[0], str):
        raise SpeechValidationError("Sarvam response is missing base64 'audios[0]'.")

    try:
        audio_bytes = base64.b64decode(audios[0], validate=True)
    except (binascii.Error, ValueError) as exc:
        raise SpeechValidationError("Sarvam returned invalid base64 audio.") from exc

    mime_type, ext = validate_audio_bytes(audio_bytes, CODEC_MIME_TYPES[verified_codec])
    return {
        "audioBytes": audio_bytes,
        "mediaType": mime_type,
        "ext": ext,
        "byteLength": len(audio_bytes),
        "sha256": hashlib.sha256(audio_bytes).hexdigest(),
        "paidChars": len(clean_text),
        "providerRequestId": str(body.get("request_id") or "")[:120],
        "model": verified_model,
        "speaker": verified_speaker,
        "languageCode": lang,
        "codec": verified_codec,
    }
