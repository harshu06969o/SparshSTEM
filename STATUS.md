# SparshSTEM Status

Last updated: **2026-12-26**

## Current Stage

**Studio draft pipeline wired (`POST /api/studio/drafts`, strict draft schema, 1 bounded repair, cache bypass, and selectable overlays).**
All backend tests (`21 passed`), frontend unit/regression tests (`12 passed`), Vite production build (`Pass`), and Playwright E2E smoke tests (`8 passed`) are green. Live local Ollama inference remains **`BLOCKED`** (Ollama not installed on this machine).

## Files Created or Updated

### Backend (`backend/`)
- `backend/ai.py` — added strict draft models (`DraftPart`, `DraftConnection`, `CircuitDraftContent`, `StudioDraftRecord`) completely separate from published `LessonPack`; caps strings/parts/connections/unresolved items, forbids extra fields/HTML/URLs/self-approval, enforces finite crop-relative boxes (no silent clamping), cross-field consistency (`no_circuit_visible` requires empty parts/connections), allowed `evidenceRefs` verification, delimited untrusted nearby Hindi evidence prompt, **at most 1 bounded repair attempt** for invalid structure only, and server-derived `cropHashSha256` & `provenance="live_ai_draft"` (no `sample.json` fallback)
- `backend/main.py` — added Bearer-protected `POST /api/studio/drafts` behind `require_studio_bearer`; derives crop PNG + hash server-side via `crop_page()`; serializes inference via `asyncio.Semaphore(1)` + `asyncio.wait_for`; caches drafts by `sha256(crop + page + bounded_context + model)` (`MAX_DRAFT_CACHE_ENTRIES = 32`); supports real `bypassCache=True` ("Generate again"); preserves previous cached draft on timeout/failure; purges cache on `DELETE /api/studio/documents/{doc_id}`; accepts injectable `draft_generator` for deterministic tests
- `backend/test_app.py` — added 2 comprehensive regression tests (total `21`): 1 bounded repair retry on invented `evidenceRef`, prompt-injection text wrapped in untrusted delimiter, rejection of invented ID / HTML / approval fields, honest `unsupported` status on blank page; endpoint cache hit vs `bypassCache=True`, timeout leaving previous cached draft recoverable, changed crop changing `cropHashSha256` & model input, and delete purging cache

### Frontend (`frontend/`)
- `frontend/api.js` — added `generateStudioDraft(payload, token, signal)` sending Bearer token header only
- `frontend/Studio.jsx` — added Section 5 Draft Generation & Review with honest statuses (`idle`, `generating`, `ready_for_review`, `cached`, `unsupported`, `failed` — no fake progress percentages), duplicate-submit disable, stale response guard (`draftRequestSeqRef`), Retry preserving previous draft, teacher-only **`Generate again`** (`bypassCache: true`), selectable draft box overlays over the crop image, Hindi overview, **Observed** vs **Inferred function** separation, connections with certainty + evidence refs, unresolved items, and server-derived model/time/hash/edition/provenance
- `frontend/styles.css` — added styles for draft overlay buttons, observed/inferred detail cards, and active selection ring
- `frontend/e2e.spec.js` — added Test 8 (total `8`) covering Generate draft (`cached`), **Generate again** (`bypassCache: true` → `ready_for_review`), and simulated `504` timeout keeping the previous draft recoverable

### Root Docs
- `README.md` — updated stage banner and plain-English notes on separate draft schemas, bounded repair, and `asyncio.Semaphore(1)`
- `STATUS.md` — updated with exact results, blocked live inference note, skipped checks, and next step

### Unchanged
- `backend/checks.py`, `backend/models.py`, `backend/pdf.py`, `backend/sample.json`, `backend/requirements.txt`, `backend/.env.example`, `frontend/App.jsx`, `frontend/Circuit.jsx`, `frontend/circuitLogic.js`, `frontend/audio.js`, `frontend/a11y.test.js`, `frontend/circuit.test.js`, `frontend/audio.test.js`, `frontend/index.html`, `frontend/main.jsx`, `frontend/vite.config.js`, `frontend/playwright.config.js`, `frontend/package.json`, `frontend/package-lock.json`

## Commands Run and Evidence

1. **Pre-change check**
   - `ollama` check → `NOT FOUND`.
   - `pytest -v` → `19 passed, 1 warning in 23.43s`; `npm test` → `12 pass, 0 fail`; `git status` clean (`## main...origin/main`).
2. **Post-change verification (all green)**
   - Backend: `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -v` → **`21 passed, 1 warning in 44.00s`** (Starlette deprecation notice for `httpx`).
   - Frontend unit/regression: `Set-Location frontend; npm test` → **`12 pass, 0 fail in 1.43s`**.
   - Production build: `Set-Location frontend; npm run build` → **Pass** (`dist/index.html 0.51 kB`, `dist/assets/index-CjmVPuQg.css 14.57 kB`, `dist/assets/index-LvI5h2Qa.js 276.63 kB`, `1.81s`).
   - Playwright E2E (solo): `Set-Location frontend; npm run test:e2e` → **`8 passed (1.3m)`** in system Chrome.

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Backend tests (`pytest -v`) | **Pass** | `21 passed, 1 warning` — includes draft repair, prompt-injection delimiter, rejected IDs/HTML/refs, blank-page `unsupported`, cache bypass, timeout recovery, and crop-hash change. |
| Frontend unit/regression (`npm test`) | **Pass** | `12 pass, 0 fail` — learner view and Studio security guards intact. |
| Production build (`npm run build`) | **Pass** | Clean build into `frontend/dist/`. |
| Playwright E2E (`npm run test:e2e`) | **Pass** | `8 passed (1.3m)` — includes draft generate, `Generate again` cache bypass, and `504` recovery keeping previous draft. |
| Live local Ollama draft inference | **Blocked** | Ollama is not installed and no `qwen3-vl` model is pulled yet; all draft tests used mocked HTTPX / injected `draft_generator` / Playwright route mocks. |

## Open Risks

- **Live Qwen3-VL draft quality still unverified**: Requires installing Ollama and pulling `qwen3-vl:2b` (or `4b`) to test a real circuit crop and a real blank/non-circuit page end-to-end.
- **In-memory draft cache clears on server restart**: Intentional for this prototype stage; persistent SQLite review/approval storage belongs to a later step.
- **Starlette `1.11.2` deprecation warning on `httpx`**: Carried over.

## Next Step

1. Install Ollama (if desired), pull `qwen3-vl:2b` to `D:\OllamaModels`, launch FastAPI with `STUDIO_ENABLED=1` and a local `STUDIO_TOKEN`, and test **Generate draft** on both a real circuit crop and a blank/text-only page (plus **Generate again**).
2. Share your next prompt (for example, human review/approval + SQLite persistence) when ready.
