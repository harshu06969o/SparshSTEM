# SparshSTEM Status

Last updated: **2026-12-26**

## Current Stage

**Local vision feasibility client implemented (`backend/ai.py` + `backend/.env.example`); live local inference `BLOCKED` (Ollama not installed / no model pulled yet; awaiting explicit user consent for download).**

Previous milestone preserved untouched: **`STABLE NON-AI BASELINE`** (UI unchanged).

## Reference Model Choice & Constraints

- **Reference default tag:** `qwen3-vl:2b` (`~1.9 GB` weights, `~4 GB` min RAM) — selected for this constrained Windows 11 laptop (`15.61 GB` total RAM, **`3.03 GB` free** at check time, integrated Intel Arc graphics, `12.33 GB` free on `C:`, `142.88 GB` free on `D:`).
- **Optional higher-capacity tag:** `qwen3-vl:4b` (`~3.3 GB` weights, `~6–8 GB` min RAM) — only after closing heavy background apps and moving `OLLAMA_MODELS` to `D:\OllamaModels`.
- **Loopback enforcement:** `backend/ai.py` hard-binds `http://127.0.0.1:11434/api/chat` (no user-supplied URL, no remote API, no silent tag substitution).
- **Schema vs science separation:** `VisionInspectionResult` reports `schemaValid` separately from `graphErrors` (via `checks.py`) and leaves `Human comparison` explicit so a model can never approve its own facts. `provenance` is hardcoded to `"live_ai_draft"`.

## Observed Weaknesses / Unverified Live Risks

- Live inference accuracy, Hindi label OCR quality, box precision, elapsed latency on Intel Arc, and constant-response behavior on two real drawings have **not** been observed yet because Ollama is not installed.
- Expected failure modes guarded in code & unit tests: missing model (`404`), server failure, timeout (`120s`), oversized output (`64 KiB`), invalid/non-finite JSON, self-approved `provenance` injection, hidden `message.thinking` leakage, and unsupported tags.

## Files Created or Updated

### Backend (`backend/`)
- `backend/ai.py` — HTTPX loopback client (`POST http://127.0.0.1:11434/api/chat`, `stream: false`, `think: false`, `options.temperature: 0.1`, raw base64 PNG in `images`, `VisionModelOutput.model_json_schema()` in `format`), pure stdlib PNG `IHDR` dimension check, untrusted-image-text prompt, explicit typed errors (no fallback to `sample.json`), `detect_constant_response()`, and opt-in CLI smoke tool (`--enable-live-ai`, optional `--compare-image`)
- `backend/.env.example` — server-side env template (`OLLAMA_MODEL`, `OLLAMA_TIMEOUT_SECONDS`, `OLLAMA_MAX_OUTPUT_BYTES`, `OLLAMA_ENABLE_LIVE=0`); intentionally omits `OLLAMA_BASE_URL`
- `backend/test_app.py` — added 4 mocked unit/regression tests (total `16`): PNG dimensions & rejection; exact loopback payload & hidden `thinking` suppression; all explicit error paths (`UnsupportedModelError`, `MissingModelError`, `OllamaRequestError`, `ModelTimeoutError`, `OversizedOutputError`, `InvalidAIOutputError`, forbidden self-approved `provenance`) + constant-response detection; CLI opt-in block exit code `2`

### Root Docs
- `README.md` — updated stage banner, file tree, pull/confirm/smoke CLI commands, loopback binding note, and schema-vs-science explanation
- `STATUS.md` — updated with Ollama/resource check, reference model choice, blocked live inference status, exact results, skipped checks, and next step

### Unchanged
- Entire `frontend/` directory (UI preserved unchanged from the stable non-AI baseline), `backend/main.py`, `backend/models.py`, `backend/checks.py`, `backend/sample.json`, `backend/requirements.txt`.

## Commands Run and Evidence

1. **Ollama & resource check**
   - `ollama` not found on `PATH` or at `%LOCALAPPDATA%\Programs\Ollama\ollama.exe`; `OLLAMA_MODELS` unset.
   - RAM: `3.03 GB` free / `15.61 GB` total. Disk free: `C: 12.33 GB`, `D: 142.88 GB`, `E: 152.01 GB`.
2. **Pre-change tests**
   - `pytest -v` → `12 passed, 1 warning in 12.04s`; `npm test` → `12 pass, 0 fail in 3.96s`.
   - `git status --short --branch` → `## main...origin/main [ahead 1]` (clean).
3. **`.gitignore` check**
   - `git check-ignore -v backend/.env` → `.gitignore:10:.env` (ignored).
   - `git check-ignore -v backend/.env.example` → `.gitignore:12:!.env.example` (kept tracked).
4. **Post-change verification**
   - Backend: `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -v` → **`16 passed, 1 warning in 8.46s`** (Starlette deprecation notice for `httpx`).
   - Frontend unit/regression: `Set-Location frontend; npm test` → **`12 pass, 0 fail in 1.47s`**.
   - Production build: `Set-Location frontend; npm run build` → **Pass** (`dist/index.html 0.51 kB`, `dist/assets/index-CJAfIzFC.css 11.84 kB`, `dist/assets/index-DKH06zwM.js 259.16 kB`, `12.21s`).

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Backend tests (`pytest -v`) | **Pass** | `16 passed, 1 warning` — includes mocked `ai.py` payload, error paths, constant-response check, and CLI opt-in gate. |
| Frontend unit/regression (`npm test`) | **Pass** | `12 pass, 0 fail` — UI unchanged. |
| Production build (`npm run build`) | **Pass** | Clean build into `frontend/dist/`. |
| Live local Ollama inference (`--enable-live-ai`) | **Blocked** | Ollama is not installed and no model (`qwen3-vl:2b` / `qwen3-vl:4b`) is pulled yet; large download deferred until explicit user consent. |
| Playwright E2E (`npm run test:e2e`) | **Skipped** | Frontend UI files were untouched in this task; re-run whenever UI changes resume. |

## Open Risks

- **Live vision feasibility is still unproven**: Only mocked HTTPX unit tests ran. Do not claim Qwen3-VL accuracy until two real distinct local PNG drawings run through `backend/ai.py --enable-live-ai`.
- **Tight free RAM (`3.03 GB` free)**: Close heavy background apps before running `qwen3-vl:2b` (`~4 GB` min RAM) or `qwen3-vl:4b` (`~6–8 GB` min RAM).
- **Low `C:` free disk (`12.33 GB`)**: Set `OLLAMA_MODELS=D:\OllamaModels` before pulling weights.
- **Starlette `1.11.2` deprecation warning on `httpx`**: Carried over.

## Next Step

1. Confirm whether you want to install Ollama (`winget install Ollama.Ollama`), set `OLLAMA_MODELS=D:\OllamaModels`, and pull **`qwen3-vl:2b`** (`~1.9 GB`) or **`qwen3-vl:4b`** (`~3.3 GB`).
2. Run `backend/ai.py --enable-live-ai` on two distinctly different local PNG diagrams and fill in the human scientific comparison.
