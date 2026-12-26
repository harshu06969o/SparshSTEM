# SparshSTEM Status

Last updated: **2026-12-26**

## Current Stage

**Accessible V–I graph explorer (`Graph.jsx`) with bounded `250–650 Hz` Web Audio sonification, native HTML data table, separate `original_demo` 5 Ω worked example, and backend schema shape checks.**
Backend (`33 passed, 1 skipped`), frontend unit (`18 passed`), Vite production build (`148ms`), and Playwright E2E (`15 passed in 23.0s`, exit `0`) are all green.

## Files Created or Updated

### Backend (`backend/`)
- `backend/models.py` — adds `SlopeDirection`, `detect_graph_slope_direction()`, and extends `GraphSection` with `xUnitHi`, `xUnitEn`, `yUnitHi`, `yUnitEn`, `slopeDirection`, `isQualitative`, `provenance` (default `"original_demo"`), `sourceNote`, `summaryHi`, plus `validate_shape_agrees_with_summary()` enforcing numeric points for non-qualitative graphs and rejecting `slopeDirection` mismatches. (`backend/sample.json` remains unchanged with `graph: null`.)
- `backend/speech.py` — updates `extract_review_audio_targets()` graph clip text to include axis labels, units, and `summaryHi`.
- `backend/store.py` — includes `"graph": content.get("graph")` in `_build_public_snapshot()` and preserves `graph` in `clone_published_pack_to_draft()`.
- `backend/test_app.py` — adds `test_reviewed_vi_graph_schema_shape_agreement_and_qualitative`.

### Frontend (`frontend/`)
- `frontend/graphLogic.js` *(new)* — defines sonification bounds (`250–650 Hz`, `450 Hz` midpoint, `0.12` max gain, `0.02s` attack / `0.04s` release, `460 ms` step), `WORKED_5_OHM_EXAMPLE` (`I` horizontal `[0, 0.2, 0.4, 0.6]` A, `V` vertical `[0, 1, 2, 3]` V, `provenance: "original_demo"`), `sanitizeGraphPoints()`, `detectTrendDirection()`, `mapYToFrequencyHz()`, `describeGraphSummary()`, and `formatPointReadout()`.
- `frontend/Graph.jsx` *(new)* — renders an `aria-hidden` inline SVG alongside a native HTML `<table>`, **Previous point**, **Next point**, **Play trend**, **Stop**, **Replay summary**, **Silent mode** toggle, optional `<input type="range">` slider, lazy user-gesture `AudioContext` with oscillator stop and context close cleanup, unavailable-audio fallback, qualitative/single-point/zero-range/missing handling, and source switcher keeping textbook graphs separate from the `original_demo` 5 Ω worked example.
- `frontend/App.jsx` — imports and renders `<Graph>` below `<Circuit>`, passing `pack.graph`, `uiLang`, `onStopAudio`, and `onAnnounce`.
- `frontend/styles.css` — adds `.graph-card`, `.graph-slider-row`, `.graph-figure`, `.graph-svg`, `.graph-axis`, `.graph-line`, `.graph-point*`, `.graph-axis-label`, `.graph-table-wrap`, `.graph-table`, and `.graph-row-active`.
- `frontend/package.json` — adds `graph.test.js` to the `test` script.
- `frontend/graph.test.js` *(new)* — tests 5 Ω worked example (`I` horizontal, `V` vertical, `0.4 A / 2 V` readout, `0 -> 250 Hz`, `3 -> 650 Hz`), decreasing, flat/zero-range, single-point, missing/non-finite points, and qualitative summary.
- `frontend/e2e.spec.js` — adds Test 15 (buttons-only trend navigation and `0.4 A, 2 V` readout) and scopes two existing `.provenance-badge` assertions (Tests 8 and 10) to `.chapter-bar .provenance-badge` so they do not collide with the Graph card's provenance badge.

### Root Docs
- `README.md` — updates stage banner, file tree, and plain-English explanation of `Graph.jsx`, `graphLogic.js`, and `GraphSection`.
- `STATUS.md` — records exact commands, pass/fail/skipped status, open risks, and next step.

## Commands Run and Evidence

1. **Frontend unit tests (after app edits; unchanged by E2E selector edit)**
   - `Set-Location frontend; npm test` → **`18 pass, 0 fail in 132.90ms`**.
2. **Production frontend build (after app edits; unchanged by E2E selector edit)**
   - `Set-Location frontend; npm run build` → **Pass (`148ms`)**, `dist/assets/index-DNUuakt8.js 358.56 kB`.
3. **Backend tests (after backend edits)**
   - `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -q` → **`33 passed, 1 skipped, 1 warning in 8.54s`**.
4. **Playwright E2E initial run (before selector fix)**
   - `Set-Location frontend; npm run test:e2e` → `13 passed, 2 failed (25.0s)` — strict-mode `.provenance-badge` collision in Tests 8 and 10 (`2` elements: `.chapter-bar` + `.graph-card`).
5. **Playwright E2E re-run (after scoping Tests 8 and 10 to `.chapter-bar .provenance-badge`)**
   - `Set-Location frontend; npm run test:e2e` → **`15 passed (23.0s)`**, exit `0`.

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Backend tests (`pytest -q`) | **Pass** | `33 passed, 1 skipped, 1 warning in 8.54s` (opt-in live Ollama smoke skipped; Starlette `httpx` deprecation warning persists). |
| Frontend unit/regression (`npm test`) | **Pass** | `18 pass, 0 fail in 132.90ms` — includes 5 Ω `0.4 A / 2 V`, increasing/decreasing/flat/single-point/missing/qualitative, and `250–650 Hz` pitch bounds. |
| Production build (`npm run build`) | **Pass** | Built cleanly in `148ms` into `frontend/dist/`. |
| Playwright E2E (`npm run test:e2e`) | **Pass** | `15 passed (23.0s)`, exit `0` — all prior tests plus Test 15 buttons-only V–I readout & trend check. |
| Audible Web Audio listening check | **Skipped** | Automated headless Chromium checks DOM/readouts; subjective pitch comfort (`250–650 Hz`) and gain cap need a quick manual listen. |
| Opt-in live Ollama / Marker+Surya / paid Sarvam | **Skipped / Blocked** | Carried over (`C:` `6.08 GB` free; Ollama & Marker/Surya uninstalled; Sarvam key unset; `0 chars / ₹0.00` spent). |
| Physical Android TalkBack field comparison | **Skipped** | No physical Android device attached in this environment. |

## Open Risks

- **Audible pitch & volume check pending**: Verify `Play trend` and `Stop` with real speakers/headphones to confirm `250–650 Hz` tones sound gentle and stop cleanly.
- **No physical Android TalkBack testing yet**: Desktop Chromium checks passed; real TalkBack focus order and announcements on a low-end phone remain untested.
- **Uncommitted edits in working tree**: Changes across the latest three stages (spatial mode, switch experiment, and V–I graph) are currently uncommitted (nothing auto-committed).
- **Carried-over environment blockers**: `C:` free space (`6.08 GB`), Ollama uninstalled, Marker/Surya uninstalled, Sarvam key unset, Starlette `httpx` deprecation warning.

## Next Step

1. Open the running app (`http://127.0.0.1:5173`), scroll to the **5 Ω V–I graph** card, step to **0.4 A, 2 V** using **Next point** alone, listen with **Play trend** / **Stop**, toggle **Silent mode**, and check **Replay summary**.
2. Share your next prompt when ready.
