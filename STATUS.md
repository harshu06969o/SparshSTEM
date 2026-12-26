# SparshSTEM Status

Last updated: **2026-12-26**

## Current Stage

**Approved Hindi audio staging, optional Sarvam Bulbul synthesis adapter, clone-to-draft republishing, and honest audio-coverage checks implemented.**
Backend (`31 passed, 1 skipped`), frontend unit/regression (`14 passed`), Vite production build (`429ms`), and Playwright E2E (`12 passed in 23.5s`, exit `0`) are green. Actual paid Sarvam usage: **`0 characters / ₹0.00`** (no live billable API call invoked). Live Ollama & Marker/Surya remain **`BLOCKED`**.

## Files Created or Updated

### Backend (`backend/`)
- `backend/speech.py` — implements stable-ID clip extraction (`overview`, `part_<id>`, `dir_<id>`, `equation`, `graph`, `practice_<id>`), technical-word & unit QA detector (`Ω`, decimals, powers, physics terms, English tokens), real audio container magic-byte validation (`wav`, `mp3`, `ogg`, `flac`, `aac`, `<= 8 MiB`), canonical dedup key (content + voice + language + model + codec + version), dry-run character & approximate INR list-rate estimator (`bulbul:v3` ~`₹3.00`/1k chars, `bulbul:v4-flash` ~`₹2.00`/1k chars), `compute_audio_coverage()` (never claims complete offline narration when any essential clip is missing), and optional server-side Sarvam Bulbul REST client (`POST https://api.sarvam.ai/text-to-speech`, `api-subscription-key`, `language_code: "hi-IN"`, `model`, compatible `speaker`, `output_audio_codec`, decodes `audios[0]` base64, requires `confirm_billable=True`, zero retries on `401`/`402`/`403`, capped retries on transient errors/network loss, zero student data sent).
- `backend/store.py` — adds private `audio_clips` staging table (`backend/runtime/audio_staging/`), `stage_audio_clip()`, `list_audio_clips_for_draft()`, `find_audio_clip_by_dedup_key()`, `get_existing_audio_dedup_keys()`, `review_staged_audio_clip()`, `get_staged_audio_bytes()`, and `clone_published_pack_to_draft()` (clones immutable `vN` into a new draft linked to `pack_id` so audio updates publish as `v(N+1)` without mutating `v1..vN`). `save_review_revision()` automatically invalidates any staged clip whose phrase `text_hash` changed. `publish_review()` copies only `approved + permitted + hash-matching` clips into `backend/runtime/published/` with `byteLength`, `mediaType`, `sha256`, `clipId`, and `sourceType` plus honest `audioCoverage`.
- `backend/models.py` — adds optional `byteLength`, `clipId`, `sourceType`, `textHash` on `AssetItem` and optional `audioCoverage` on `LessonPack` (`sample.json` stays unchanged).
- `backend/main.py` — adds Bearer-protected Studio routes: `GET /api/studio/audio/targets/{draft_id}`, `POST /api/studio/audio/dry-run`, `POST /api/studio/audio/import`, `POST /api/studio/audio/synthesize`, `POST /api/studio/audio/clips/{clip_record_id}/review`, `GET /api/studio/audio/clips/{clip_record_id}/preview`, and `POST /api/studio/packs/{pack_id}/clone-draft`; accepts injectable `tts_synthesizer` for stubbed tests. Requires **no** `SARVAM_API_KEY` at startup.
- `backend/.env.example` — documents optional backend-only `SARVAM_API_KEY`, `SARVAM_MODEL`, `SARVAM_SPEAKER`, and `SARVAM_CODEC` (never `VITE_*`).
- `backend/test_app.py` — added 2 tests (total `32`: `31 passed, 1 skipped`): `test_speech_sarvam_contract_errors_and_retries` (missing billing confirm, incompatible speaker, non-`hi-IN` rejection, exact REST schema using `language_code` + `audios[]`, `401`/`402` no retry, network loss capped retries, corrupt audio rejection) and `test_speech_import_dedup_invalidation_clone_and_incomplete_publish` (clone `v1` → import human WAV → auth-gated preview → dedup blocks double-billing → publish `v2` with incomplete `audioCoverage` → edit phrase invalidates staged clip & blocks re-approval `422`).

### Frontend (`frontend/`)
- `frontend/audio.js` — extends `findReviewedAudioAsset()` to match `clipId` / `audio_part_<id>` and adds `getAudioCoverageSummary()` (never claims complete offline narration when essential clips are missing).
- `frontend/api.js` — adds Bearer-protected `clonePackToDraft`, `fetchAudioTargets`, `importHumanAudioClip`, and `reviewStagedAudioClip`.
- `frontend/App.jsx` & `frontend/Circuit.jsx` — displays honest `"अधूरा ऑफ़लाइन ऑडियो"` / `"Incomplete offline narration"` notice when essential clips are missing; prefers approved audio without requiring any browser speech engine, then `hi-IN` voice fallback, then always full Hindi transcript.
- `frontend/Review.jsx` — adds **Audio Clips & Pronunciation Review** section (targets, technical words/units QA list, dry-run char/cost estimate, human recording import, approve & permit / reject controls) and **Clone vN to draft** button inside **Published Immutable Pack**.
- `frontend/audio.test.js` — added test (total `14`) verifying `clipId` matching and incomplete `audioCoverage` honesty.
- `frontend/e2e.spec.js` — added Test 12 (total `12`) playing a real generated Hindi WAV clip with `window.speechSynthesis = undefined` and verifying the `"अधूरा ऑफ़लाइन ऑडियो"` banner.

### Root Docs
- `README.md` — updated stage banner, file tree, verified Sarvam REST schema notes, and human-recording fallback documentation (with equivalent labels `human_recording` vs `sarvam_bulbul`).
- `STATUS.md` — updated with exact test/build results, zero paid usage record, skipped/blocked checks, and next step.

## Paid API Usage Record

- **Sarvam Bulbul calls executed:** `0`
- **Actual characters billed / INR spent:** `0 characters / ₹0.00` (all tests used stubbed transports and in-memory WAV files).

## Commands Run and Evidence

1. **Pre-change check (`task-720`)**
   - `pytest -v` → `29 passed, 1 skipped, 1 warning in 16.78s`; `npm test` → `13 pass, 0 fail in 140.61ms`.
2. **Post-change backend, unit, and build (`task-782`)**
   - `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -v` → **`31 passed, 1 skipped, 1 warning in 12.48s`**.
   - `Set-Location frontend; npm test` → **`14 pass, 0 fail in 121.78ms`**.
   - `Set-Location frontend; npm run build` → **Pass** (`dist/index.html 0.51 kB`, `dist/assets/index-EFtHRbRx.css 17.55 kB`, `dist/assets/index-DT1YDOiT.js 319.06 kB`, `429ms`).
3. **Playwright E2E solo (`task-787`)**
   - `Set-Location frontend; npm run test:e2e` → **`12 passed (23.5s)`**, exit `0`.

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Backend tests (`pytest -v`) | **Pass** | `31 passed, 1 skipped, 1 warning in 12.48s` — Sarvam REST contract, `401`/`402`/network retries, bad audio bytes, human WAV import, dedup, clone-to-draft, incomplete `audioCoverage`, phrase-change invalidation. |
| Opt-in live Ollama smoke | **Skipped** | `RUN_LIVE_AI_SMOKE=1` not set; Ollama not installed locally. |
| Live billable Sarvam Bulbul synthesis | **Skipped / Not Authorized** | No `SARVAM_API_KEY` set and no explicit billable approval given (`0 chars / ₹0.00`). |
| Real Marker + Surya Hindi OCR comparison | **Blocked / Untested** | Optional `marker-pdf` / `surya-ocr` not installed (`C:` has only `6.08 GB` free; awaiting approval for `D:`). |
| Frontend unit/regression (`npm test`) | **Pass** | `14 pass, 0 fail in 121.78ms`. |
| Production build (`npm run build`) | **Pass** | Built cleanly in `429ms` into `frontend/dist/`. |
| Playwright E2E (`npm run test:e2e`) | **Pass** | `12 passed (23.5s)`, exit `0` — real WAV playback with `speechSynthesis = undefined` + incomplete offline narration notice. |
| Physical Android TalkBack check | **Skipped** | No physical Android device attached in this environment. |

## Open Risks

- **No real human-recorded Hindi narration clips imported yet**: Human-recording pipeline is verified with valid silent PCM WAV test files; real voice recordings should be imported and reviewed for pronunciation of `Ω`, decimals, powers, and Hindi physics terms before learner release.
- **Sarvam pricing & terms can change**: Published pay-as-you-go rates (`₹3.00`/`₹2.00` per 1k chars) are used only as approximate dry-run estimates.
- **Tight `C:` disk space (`6.08 GB` free)**, **Ollama**, and **Marker/Surya** blockers remain carried over.
- **Starlette `1.11.2` deprecation warning on `httpx`**: Carried over.

## Next Step

1. Record or import real Hindi narration clips for `overview` and each part in **Review → Audio Clips & Pronunciation Review**, approve/permit each clip, publish a new version via **Clone vN to draft**, and verify playback with `speechSynthesis` disabled.
2. Share your next prompt when ready (or approve installing Ollama / Marker on `D:` / setting `SARVAM_API_KEY` if you want live synthesis).
