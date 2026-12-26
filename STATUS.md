# SparshSTEM Status

Last updated: **2026-12-26**

## Current Stage

**Step 03 — Accessible `Circuit.jsx`, order-independent navigation, and `backend/checks.py`.**
Backend pytest suite (`12 passed`), frontend Node regression suites (`7 passed`), and Vite production build (`209ms`) all pass. Live browser/keyboard inspection and physical Android TalkBack testing remain skipped/open as noted below.

## Files Created or Updated in Step 03

### Backend (`backend/`)
- `backend/checks.py` — reusable pure checks for language-independent ASCII IDs, missing/duplicate IDs, self-links, duplicate undirected links, invalid/out-of-bounds boxes, nonfinite values (`NaN`/`inf` and `bool`), and broken traversals; includes `check_diagram_dict()` for pre-flight/unit testing
- `backend/models.py` — delegates box, ID, link, and traversal validation to `backend/checks.py` (single source of truth) and checks finite numbers in `GraphSection.points`
- `backend/test_app.py` — added 3 regression tests (total `12`): missing ID + self-link + nonfinite + localized ID rejection; shuffled `parts` array preserving traversal; unknown node + out-of-bounds box + broken link

### Frontend (`frontend/`)
- `frontend/circuitLogic.js` — pure order-independent graph builder, topology guard (`verified_series_loop` vs `unknown_layout`), closed-loop step transition logic (`getStepTransition`), neighbor lookup, and shared `400 × 280` SVG coordinate table with a true 14-unit gap between cell plates and conventional current polarity on the series ammeter
- `frontend/Circuit.jsx` — semantic HTML ordered list outside the `aria-hidden="true"` SVG as the primary screen-reader path; connected neighbours list treating wires as connections; **Previous**, **Next** (closes loop back to first part, announces completion, and stops), **Replay text**, and **Back to overview**; outline + text + shape (`◆`/`✓`/`○`) highlighting; honest visited tracking without claiming comprehension; unknown-layout warning omitting uncertain relationships; zero drag handlers
- `frontend/App.jsx` — integrates `Circuit` and `circuitLogic.js`, tracks `loopCompleted` and `visitedIds`, handles Replay text (`clear + 40ms` re-announce), and shifts focus cleanly at loop-complete and start boundaries
- `frontend/styles.css` — styles for semantic part states (dashed/solid/thick), connected neighbor buttons, warning banner, loop-complete banner, NCERT SVG symbols (short thick `−` / long thin `+` cell plates, closed plug key `(•)`, filament lamp, series ammeter `A`), and diamond/circle selection markers
- `frontend/circuit.test.js` — 4 Node built-in regression tests executing real `circuitLogic.js` (shuffled JSON part order + 14-unit cell gap check; unknown node + out-of-bounds box + broken link omitted safely; closed-loop return + completion + stop; `Circuit.jsx` semantic list outside `aria-hidden` SVG and zero drag handlers)
- `frontend/package.json` — updated `"test"` to run both `a11y.test.js` and `circuit.test.js`

### Root Docs
- `README.md` — updated stage banner, file tree, and plain-English Step 03 concepts
- `STATUS.md` — updated with Step 03 commands, evidence, skipped checks, and next step

### Unchanged
- `backend/main.py`, `backend/sample.json`, `backend/requirements.txt`, `frontend/index.html`, `frontend/api.js`, `frontend/main.jsx`, `frontend/vite.config.js`, `frontend/a11y.test.js`, `frontend/package-lock.json`

## Commands Run and Evidence

1. **Pre-change check**
   - `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -v` → `9 passed, 1 warning in 1.85s`
   - `Set-Location frontend; npm test` → `3 pass, 0 fail in 109.90ms`
   - `git status --short --branch` → `## main...origin/main` (clean)
2. **Post-change verification (after adjusting selected SVG state label Y-position to avoid colliding with cell/bulb/ammeter symbols)**
   - Backend: `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -v` → **`12 passed, 1 warning in 0.62s`** (`StarletteDeprecationWarning: Using httpx with starlette.testclient is deprecated; install httpx2 instead.`).
   - Frontend tests: `Set-Location frontend; npm test` → **`7 pass, 0 fail in 128.03ms`** (`a11y.test.js` + `circuit.test.js`).
   - Production build: `Set-Location frontend; npm run build` → **Pass** (`dist/index.html 0.48 kB`, `dist/assets/index-B1AbSiR6.css 10.51 kB`, `dist/assets/index-Cj82kln7.js 246.09 kB`, `209ms`).

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Backend tests (`pytest -v`) | **Pass** | `12 passed, 1 warning in 0.62s` — includes `checks.py` and reordered JSON tests. |
| Frontend tests (`npm test`) | **Pass** | `7 pass, 0 fail` — contrast/a11y invariants, reordered parts, cell gap, unknown layout omission, loop completion + stop, no drag handlers. |
| Production frontend build (`npm run build`) | **Pass** | Built cleanly in `209ms` into `frontend/dist/`. |
| Live browser & keyboard-only UI demo | **Skipped** | Chrome remote debugging (`chrome://inspect/#remote-debugging`, `DevToolsActivePort`) was unavailable in Step 01 and not enabled here; manual steps listed in reply. |
| Physical Android TalkBack test | **Skipped** | Requires a real Android device with TalkBack (confirm zero double-read with `aria-hidden` SVG, loop-complete announcement, Replay text timing, and mixed Hindi/English TTS). |

## Open Risks

- **SVG symbol spacing & Hindi labels need visual eyes**: Calculated coordinates leave clear gaps between plates, wires, outer outlines, and `"◆ चुना गया"`, but real font metrics on Windows (`Nirmala UI`) and Android (`Noto Sans Devanagari`) need visual confirmation at `360px` and `200%` zoom.
- **Replay text `40ms` timer**: Clearing then re-setting the polite live region works on common screen readers, but actual Android TalkBack cadence should be checked on hardware.
- **Static & logic tests do not replace real browser Tab/TalkBack testing**.
- **Starlette `1.11.2` deprecation warning on `httpx`**: Carried over from Step 01.
- **Low `C:` free disk (`9.55 GB`) and tight RAM (`1.31 GB` free at Stage 0)**: Carried over for later AI/PDF stages.

## Next Step

1. Visually inspect the schematic SVG, true cell plate gap, and keyboard-only flow (including completing the closed loop and pressing **Replay text**) in a browser.
2. Optionally commit Step 03 locally when verified.
3. Share the prompt for Step 04 when ready.
