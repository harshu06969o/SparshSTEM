# SparshSTEM Status

Last updated: **2026-12-26**

## Current Stage

**Teacher Studio implemented (`backend/pdf.py`, opt-in auth-gated `/api/studio` routes, `frontend/Studio.jsx`).**
All backend tests (`19 passed`), frontend unit/regression tests (`12 passed`), Vite production build (`Pass`), and Playwright E2E smoke tests (`7 passed`) are green. Live Ollama vision inference remains **`BLOCKED`** until Ollama is installed and a model is pulled with your consent.

## Files Created or Updated

### Backend (`backend/`)
- `backend/pdf.py` — bounded separate `pypdfium2 5.16.0` worker process (`--worker`, serialized with `threading.Lock`, `30s` timeout, one page per render, pure stdlib PNG encoder with zero Pillow dependency); validates `%PDF-` signature, max `15 MiB`, max `40` pages, `4 MP` pixel budget, max `8:1` aspect ratio, encrypted/malformed errors, upright rotation via PDFium, random 32-hex IDs in ignored `backend/runtime/`, 30-min TTL cleanup, explicit delete, and honest `assess_extracted_text()` checking garbled replacement/PUA glyphs **before** short-length checks
- `backend/main.py` — authoring routes `/api/studio/*` disabled by default (`404`); registered only when `STUDIO_ENABLED=1` and `STUDIO_TOKEN` (`>= 24` chars). Checks loopback host (`127.0.0.1` / `::1` / `testclient`), rejects query-string `?token=`, verifies `Authorization: Bearer` via `hmac.compare_digest`, applies native FastAPI `max_body_size` pre-buffering limit plus second streamed `15 MiB` cap, and uses no broad CORS
- `backend/requirements.txt` — pinned `pypdfium2==5.16.0` and `python-multipart==0.0.37` alongside existing dependencies
- `backend/.env.example` — added `STUDIO_ENABLED=0` and commented `STUDIO_TOKEN=` generation command (server-side only)
- `backend/test_app.py` — added 3 tests (total `19`): studio disabled by default & weak token rejected; missing/query token `401`, bad signature `422`, oversized `413`, random ID upload ignoring user filename, render page + extracted text, bad page `422`, invalid crop `422`, valid crop PNG dimensions, explicit delete; garbled OCR classification & TTL cleanup

### Frontend (`frontend/`)
- `frontend/Studio.jsx` — separate teacher view reached via explicit footer button (`शिक्षक स्टूडियो` / `Teacher Studio`); keeps bearer token strictly in React `useState` session memory (never `localStorage`, `sessionStorage`, URL, or `VITE_*`); prominent notice that a local token is not full school auth; official NCERT link (`https://www.ncert.nic.in/textbook/pdf/jhsc111.pdf`, never redistributed); multipart PDF upload, page selector, delete button, optional printed page & figure ref fields (with visual verification reminder), letterbox-free pointer rectangle + keyboard numeric `[x, y, width, height]` crop synced bidirectionally, crop preview, honest OCR warning banner, and editable nearby text labelled `Manual correction` vs `Raw PDF text`
- `frontend/api.js` — added `uploadStudioPdf`, `fetchStudioPage`, `cropStudioPage`, and `deleteStudioPdf` sending token exclusively in `Authorization: Bearer` header
- `frontend/App.jsx` — adds explicit footer link to Studio (`#studio`), stops audio on entering Studio, preserves learner view untouched
- `frontend/styles.css` — high-contrast styles for Studio forms, tight letterbox-free preview wrapper, crop overlay, and crop preview image (`48px` targets, double-ring focus)
- `frontend/a11y.test.js` — added code-only (comment-stripped) regression guard confirming `Studio.jsx` has no `localStorage`, `sessionStorage`, `VITE_`, or `dangerouslySetInnerHTML`, uses `autoComplete="off"` and `rel="noopener noreferrer"`
- `frontend/e2e.spec.js` — added Test 7 (total `7`) verifying explicit Studio entry, NCERT link, mocked upload/render, crop box staying locked within `< 0.01` ratio drift across `1280×800` → `360×800` resize, and `Manual correction` badge after editing text

### Root Docs
- `README.md` — updated stage banner, tree, opt-in Studio launch commands, NCERT PDF note, and concept explanations
- `STATUS.md` — updated with Step results, timeout adjustment, skipped checks, and risks

### Unchanged
- `backend/ai.py`, `backend/checks.py`, `backend/models.py`, `backend/sample.json`, `frontend/audio.js`, `frontend/audio.test.js`, `frontend/Circuit.jsx`, `frontend/circuitLogic.js`, `frontend/circuit.test.js`, `frontend/index.html`, `frontend/main.jsx`, `frontend/vite.config.js`, `frontend/playwright.config.js`, `frontend/package.json`, `frontend/package-lock.json`

## Commands Run and Evidence

1. **Pre-change check**
   - `pytest -v` → `16 passed, 1 warning in 9.17s`; `npm test` → `12 pass, 0 fail in 1.24s`; `git status` clean (`## main...origin/main [ahead 2]`).
2. **Package install & API inspection (`backend/.venv`)**
   - `uv pip install python-multipart pypdfium2` → `python-multipart==0.0.37`, `pypdfium2==5.16.0`. Confirmed `FastAPI.__init__` and `APIRouter.__init__` support `max_body_size` in `fastapi==0.168.5`.
3. **Bugs caught during testing & fixed**
   - `assess_extracted_text()` checked `len < 12` before replacement glyphs, mislabelling short garbled OCR as `sparse_or_empty` → moved garbled check first.
   - `a11y.test.js` matched our own comment mentioning `localStorage` in `Studio.jsx` → stripped JS comments before scanning code.
   - `Studio.jsx` had literal Markdown backticks inside JSX text → replaced with `<code>` tags.
   - Worker `15s` timeout fired (`504`) once during cold render under load → bumped `WORKER_TIMEOUT_SECONDS` to `30.0` and PNG `zlib` compression level `6` → `3`.
4. **Final verification (all green)**
   - Backend: `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -v` → **`19 passed, 1 warning in 54.09s`** (Starlette deprecation notice for `httpx`).
   - Frontend unit/regression: `Set-Location frontend; npm test` → **`12 pass, 0 fail in 1.39s`**.
   - Production build: `Set-Location frontend; npm run build` → **Pass** (`dist/index.html 0.51 kB`, `dist/assets/index-L91wR1O5.css 13.50 kB`, `dist/assets/index-n6ylGWGj.js 270.67 kB`, `4.48s`).
   - Playwright E2E (solo): `Set-Location frontend; npm run test:e2e` → **`7 passed (2.1m)`** in system Chrome.

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Backend tests (`pytest -v`) | **Pass** | `19 passed, 1 warning` — auth off-by-default, weak token rejection, missing/query token `401`, `413` oversized, bad sig `422`, real `pypdfium2` render & crop, bad page/crop `422`, explicit delete, garbled OCR, TTL cleanup. |
| Frontend unit/regression (`npm test`) | **Pass** | `12 pass, 0 fail` — includes `Studio.jsx` memory-only token & safe-HTML guard. |
| Production build (`npm run build`) | **Pass** | Clean build into `frontend/dist/`. |
| Playwright E2E (`npm run test:e2e`) | **Pass** | `7 passed (2.1m)` — includes Studio resize-locked crop (`< 0.01` drift) and `Manual correction` badge. |
| Real NCERT `jhsc111.pdf` visual figure-number check | **Skipped** | PDF is not bundled/redistributed; open locally from NCERT and visually verify printed pages and figure numbers. |
| Encrypted PDF real fixture test | **Skipped** | Encrypted PDF handling is implemented (`PDFEncryptedError`), though no encrypted sample PDF was committed to test it end-to-end. |
| Live local Ollama inference | **Blocked** | Ollama is not installed and no model weights have been downloaded without explicit consent. |

## Open Risks

- **Verify real NCERT `jhsc111.pdf` visually**: Hindi font encodings in PDFs sometimes extract garbled glyphs; always inspect `extractedText` and check figure numbers visually before creating a draft.
- **Encrypted PDF fixture untested**: Code catches PDFium password errors, but verify with a real password-protected PDF if needed.
- **PDF worker latency on constrained laptops**: Cold `pypdfium2` subprocess start can take several seconds (`30s` timeout cap).
- **Local bearer token is not school auth**: Never bind the studio-enabled server to a public/shared network interface (`0.0.0.0`).
- **Starlette `1.11.2` deprecation warning on `httpx`**: Carried over.

## Next Step

1. Manually open `https://www.ncert.nic.in/textbook/pdf/jhsc111.pdf` locally, launch FastAPI with `STUDIO_ENABLED=1` and a generated `STUDIO_TOKEN`, upload it in **Teacher Studio**, test pointer + numeric cropping and resize, visually verify a figure number (for example an electric circuit figure), and click **Delete temporary PDF** afterward.
2. Decide whether to install Ollama / pull `qwen3-vl:2b` or share your next prompt.
