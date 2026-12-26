# SparshSTEM Status

Last updated: **2026-12-26**

## Milestone Tag

**`STABLE NON-AI BASELINE` (Step 04)** — All core non-AI learning flows are verified with backend tests (`12 passed`), frontend Node tests (`12 passed`), Vite production build (`Pass`), and real Chrome Playwright E2E smoke tests (`6 passed`). Zero cloud services, zero AI models, zero remote fonts.

## Files Created or Updated in Step 04

### Frontend (`frontend/`)
- `frontend/audio.js` — single playback controller (`createAudioController`) preferring safe relative reviewed local audio (`provenance === "reviewed_pack"`) and using `speechSynthesis` strictly with a real `hi-IN` voice as a temporary fallback; handles late `voiceschanged` loading, missing engine, wrong language, cancellation tokens (`playbackToken`), `pagehide`/`beforeunload` cleanup, explicit opt-in narration toggle (default OFF, never auto-plays over TalkBack), and validated non-sensitive `localStorage` preferences (`sparshstem.audioPrefs.v1`)
- `frontend/audio.test.js` — 5 Node regression tests covering reviewed-audio precedence & unsafe URL rejection, default-off & validated `localStorage` prefs, missing engine / wrong language / late voice loading / cleanup, rapid part changes keeping only the final clip active while ignoring stale callbacks, and reviewed local audio play/pause/rate
- `frontend/App.jsx` — wires one StrictMode-safe `createAudioController()` instance with `destroy()` cleanup; stops stale speech on part change, lesson start, overview return, language switch, and retry; adds bilingual audio status copy and handlers
- `frontend/Circuit.jsx` — adds accessible audio controls panel (`role="switch"` app narration toggle, Play/Pause/Resume, Stop, Replay, `0.75×`–`1.5×` speed `<select>`, honest voice/source notice, and non-blocking error banner) while keeping the full Hindi transcript and primary semantic `<ol>` route always available
- `frontend/styles.css` — styles for audio panel, switch toggle, speed select, warning/source notes, and active clip status (`48px` targets, double-ring focus, WCAG AA+ contrast)
- `frontend/vite.config.js` — reads `SPARSH_API_TARGET` for isolated E2E testing and **fixed real bug**: changed proxy key `"/api"` → `"/api/"` so flat frontend module `/api.js` is no longer proxied to FastAPI (`404`)
- `frontend/index.html` — added empty inline favicon (`data:,`) to prevent harmless `404` console noise
- `frontend/a11y.test.js` — added regression guard ensuring `vite.config.js` uses `"/api/"`
- `frontend/playwright.config.js` — isolated FastAPI (`127.0.0.1:8010`) + Vite (`127.0.0.1:5174`) Playwright config defaulting to installed system Chrome (`channel: "chrome"`) with `PW_USE_CHROME=0` option for bundled Chromium; `60s` server startup timeout
- `frontend/e2e.spec.js` — 6 browser smoke tests separate from `frontend/dist/`: startup + accessible-name part switching + closed-loop stop, failed `/api/packs` recovery via Retry, missing speech engine keeping Hindi transcript, keyboard navigation + boundary focus anchoring, `360×800` phone viewport zero horizontal overflow, and rapid part changes cancelling stale speech with only final clip active
- `frontend/package.json` & `frontend/package-lock.json` — added pinned devDependency `@playwright/test@1.66.1`, updated `"test"` to include `audio.test.js`, added `"test:e2e"`

### Root Docs
- `README.md` — updated stage banner, file tree, Playwright & Chromium install commands, `hi-IN` device voice note, and concept explanations
- `STATUS.md` — tagged **`STABLE NON-AI BASELINE`** with exact commands, bug caught/fixed, device voice inventory, results, skipped checks, and next step

### Unchanged Backend (`backend/`)
- `backend/main.py`, `backend/models.py`, `backend/checks.py`, `backend/sample.json`, `backend/test_app.py`, `backend/requirements.txt` — preserved unchanged.

## Commands Run and Evidence

1. **Pre-change check**
   - `pytest -v` → `12 passed, 1 warning in 6.24s`; `npm test` → `7 pass, 0 fail`; `C:` free disk `9.31 GB`; `git status` clean on `main...origin/main`.
2. **Playwright install & real bug caught**
   - `Set-Location frontend; npm install --save-dev --save-exact @playwright/test` → `@playwright/test@1.66.1`, `0 vulnerabilities`.
   - First E2E run failed all 6 because `vite.config.js` proxied `"/api"` as a prefix, forwarding `/api.js` to FastAPI (`404 Not Found`) in dev! Fixed by changing `"/api"` → `"/api/"` and adding a regression check in `a11y.test.js`.
   - Second E2E run passed 5/6; Test 1 hit strict-mode matching both the polite `role="status"` region and `<p id="part-explanation">`. Scoped those two assertions to `#part-explanation` and `.loop-banner`.
3. **Final verification (all green)**
   - Backend: `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -v` → **`12 passed, 1 warning in 23.88s`** (slow due to concurrent Chrome voice probe; Starlette deprecation notice for `httpx`).
   - Frontend unit/regression: `Set-Location frontend; npm test` → **`12 pass, 0 fail`** (`a11y.test.js`, `circuit.test.js`, `audio.test.js`).
   - Production build: `Set-Location frontend; npm run build` → **Pass** (`dist/index.html 0.51 kB`, `dist/assets/index-CJAfIzFC.css 11.84 kB`, `dist/assets/index-DKH06zwM.js 259.16 kB`, `5.00s` under concurrent load).
   - Playwright E2E (solo run): `Set-Location frontend; npm run test:e2e` → **`6 passed (1.7m)`** against isolated FastAPI `8010` + Vite `5174` in system Google Chrome `159.0.8154.113`.
4. **Local device voice probe (system Chrome on Windows 11)**
   - Found 7 local voices including **2 `hi-IN` voices**: `Microsoft Hemant - Hindi (India)` (`hi-IN`, `local: true`) and `Microsoft Kalpana - Hindi (India)` (`hi-IN`, `local: true`), plus `en-US` and `en-IN` voices.

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Backend tests (`pytest -v`) | **Pass** | `12 passed, 1 warning` (Starlette deprecation notice for `httpx`). |
| Frontend unit/regression (`npm test`) | **Pass** | `12 pass, 0 fail` — contrast/a11y, proxy slash guard, circuit order/gap/loop, audio guards & rapid switch. |
| Production build (`npm run build`) | **Pass** | Clean build into `frontend/dist/`; Playwright stays dev-only and out of bundle. |
| Playwright E2E (`npm run test:e2e`) | **Pass** | `6 passed (1.7m)` on isolated FastAPI `8010` + Vite `5174` via system Chrome (`channel: "chrome"`). |
| Bundled Chromium install (`npx playwright install chromium`) | **Skipped** | Deferred to conserve `C:` disk (`9.31 GB` free); system Chrome ran E2E cleanly. Install command documented in README. |
| Real Android TalkBack & `hi-IN` device voice check | **Skipped** | Requires physical Android hardware; target devices may lack offline `hi-IN` TTS until installed in Android Speech Services. |

## Open Risks

- **Android offline `hi-IN` TTS voice availability**: This Windows 11 laptop has `Hemant` and `Kalpana` (`hi-IN`), but shared low-end Android phones may have zero `hi-IN` voices or only English voices — reviewed recorded Hindi audio assets should be preferred in later steps.
- **Physical TalkBack + real human ear check**: Automated tests used mocked `speechSynthesis` for rapid switching and missing-engine checks; real TalkBack focus/narration coexistence still needs device testing.
- **Starlette `1.11.2` deprecation warning on `httpx`**: Carried over from Step 01.
- **Low `C:` free disk (`9.31 GB`) and tight RAM (`1.31 GB` free at Stage 0)**: Avoid installing bundled Chromium (`~350+ MB`) or pulling Ollama weights onto `C:`.

## Next Step

1. Optionally run `git status` and create a local commit/tag for the **stable non-AI baseline** (`git tag stable-non-ai-baseline`).
2. Run a real manual check in your browser with Windows `hi-IN` speech (`Hemant` / `Kalpana`) and on an Android phone with TalkBack when available.
3. Share the prompt for Step 05 when ready.
