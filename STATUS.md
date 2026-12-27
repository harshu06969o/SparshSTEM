# SparshSTEM Status

Last updated: **2026-12-27**

## Current Stage

**Accessible offline practice (`Practice.jsx`) with AI/teacher drafting, trusted arithmetic & citation checks, native radio controls, hints, remediation links, separate first-attempt vs retry scoring, and shared-phone local reset.**
Backend (`35 passed, 1 skipped`), frontend unit (`25 passed`), Vite production build (`227ms`), and Playwright E2E (`18 passed in 1.1m`, exit `0`) are all green.

## Files Created or Updated

### Backend (`backend/`)
- `backend/checks.py` — adds `normalize_option_text()`, `find_malformed_numbers()` (catches repeated decimals like `6..0`, `6.0.1`, `NaN`, `Infinity`, and huge exponents), `verify_practice_arithmetic()` (deterministic checks for `ohms_law_current`, `ohms_law_voltage`, `ohms_law_resistance`, `current_charge_time`), and `check_practice_items()` wired into `check_review_content()` whenever `practice` is present.
- `backend/models.py` — adds `PracticeOption`, `PracticeRemediation`, `PracticeArithmeticCheck`, and extends `PracticeItem` (keeping legacy `{id, promptHi, answerHi}` compatible) with `concept`, `explanationHi`, `simpleExplanationHi`, `hintHi`, `options`, `correctOptionId`, `sourceRefs`, `remediation`, `equivalentItemId`, `arithmeticCheck`, `provenance`, and `bank: "practice"`. `backend/sample.json` remains untouched (`practice: null`).
- `backend/ai.py` — adds `PracticeDraftQuestion`, `PracticeWorkedExampleDraft`, `LessonPracticeDraftContent`, `PracticeDraftRecord`, and `generate_practice_draft()` using the same loopback Ollama endpoint with reviewed evidence IDs only, strict citation checks, duplicate-choice rejection, malformed-number rejection, trusted arithmetic verification, and `1` bounded repair attempt.
- `backend/speech.py` — updates `extract_review_audio_targets()` so rich practice items emit essential `practice_<id>` clips (prompt + explanation) and optional `practice_hint_<id>` clips.
- `backend/store.py` — wires `"practice": content.get("practice")` in `_build_public_snapshot()`, preserves `practice` in `clone_published_pack_to_draft()`, and requires explicit `confirmedPractice` teacher sign-off in `publish_review()` whenever `content.get("practice")` is non-empty.
- `backend/main.py` — adds Bearer-protected `POST /api/studio/reviews/{draft_id}/practice/draft` (uses `inference_semaphore` and injectable `practice_generator`) and `POST /api/studio/reviews/{draft_id}/practice/import` (validates duplicate options, answer keys, citations, malformed numbers, and arithmetic before saving a new revision).
- `backend/test_app.py` — adds `test_practice_draft_generation_import_validation_and_publish_gate`.

### Frontend (`frontend/`)
- `frontend/practiceLogic.js` *(new)* — defines `CHAPTER_11_PRACTICE_SET` (`original_demo`, `bank: "practice"`, short Hindi overview, two explanation levels, `6 V / 3 Ω = 2 A` worked example, 4 questions with component/graph_point/equation_term remediation and equivalent items), `verifyArithmeticCheck()`, `validatePracticeItem()`, local-only voluntary progress persistence, separate first-attempt vs retry scoring (`recordPracticeAttempt`, `getPracticeScoreSummary`), and `resetPracticeProgress()`.
- `frontend/Practice.jsx` *(new)* — displays one question at a time with native `<input type="radio">` controls, separate **Check answer** button, zero countdown timer, hint request, concept replay (via shared `audioRef`), **Standard / Simple** explanation toggle, wrong-answer remediation jump + equivalent practice item button, separate first-attempt vs retry scores, shared-phone **Reset**, complete offline Hindi text, reviewed audio clip status, and distinct **Student view** status chip.
- `frontend/api.js` — adds `generatePracticeDraft()` and `importPracticeQuestions()`.
- `frontend/Review.jsx` — adds `#practice-section` with **Teacher edit** status chip, **Generate practice draft (local AI)** button showing distinct **Generation: live_ai_draft** chip on success (and honest failure fallback), **Copy draft into review editor**, JSON import for original teacher questions, inline editing of question/explanation, and conditional `confirmedPractice` publish-gate checkbox.
- `frontend/App.jsx` — imports and renders `<Practice>` below `<MathStep>`.
- `frontend/styles.css` — adds `.practice-*` and `.status-chip-*` styles (`>= 48px` touch targets, high-contrast palette).
- `frontend/package.json` — adds `practice.test.js` to the `test` script.
- `frontend/practice.test.js` *(new)* — tests validation (invalid keys, duplicate choices with whitespace, unsupported citations, `6..0` malformed number, division-by-zero and wrong arithmetic), separate first-attempt vs retry scoring, local reset, remediation anchors, and static safety checks (`type="radio"`, zero `dangerouslySetInnerHTML`, zero `setInterval`, zero HTTP URLs).
- `frontend/e2e.spec.js` — adds Test 17 (no-network question, wrong answer + hint, remediation pointer, retry scoring separation, shared-phone reset) and Test 18 (distinct `Teacher edit` and `Generation: live_ai_draft` statuses inside Review workspace); scopes Test 1 `मूल डेमो` assertion to `.chapter-bar .provenance-badge`.

### Root Docs
- `README.md` — updates stage banner, file tree, and plain-English explanation of `Practice.jsx`, `practiceLogic.js`, AI drafting, trusted arithmetic, and teacher sign-off.
- `STATUS.md` — records exact commands, pass/fail/skipped status, open risks, and next step.

## Commands Run and Evidence

1. **Pre-change baseline checks**
   - `Set-Location frontend; npm test` → **`22 pass, 0 fail in 4067.03ms`**.
   - `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -q` → **`34 passed, 1 skipped, 1 warning in 36.58s`**.
2. **Post-change initial run (caught `6..0` regex gap)**
   - `Set-Location frontend; npm test` → `24 pass, 1 fail` (`MALFORMED_NUM_RE` missed `6..0`).
   - `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -q` → `34 passed, 1 failed, 1 skipped` (same `MALFORMED_NUMBER_RE` miss on `6..0`).
3. **Post-fix frontend unit, build, and backend tests**
   - `Set-Location frontend; npm test` → **`25 pass, 0 fail in 827.36ms`**.
   - `Set-Location frontend; npm run build` → **Pass (`227ms`)**, `dist/assets/index-KcGiTeDJ.js 422.22 kB`, `index-B7Gg1UNl.css 22.82 kB`.
   - `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -q` → **`35 passed, 1 skipped, 1 warning in 14.17s`**.
4. **Playwright E2E runs**
   - Run 1 (`task-1219`): `16 passed, 2 failed (1.7m)` — Test 17 passed (`1.7s`); Test 1 hit `.provenance-badge` collision with Practice badge, Test 18 used `/Load fault demo/i` instead of `"Open fault demo (wrong link)"`.
   - Run 2 (`task-1229`): `9 passed, 9 failed (1.2m)` — Test 1 passed; Playwright's managed E2E servers dropped transiently mid-Test 10 (`Failed to fetch` / `ERR_CONNECTION_REFUSED`; ~2.4 GB RAM free on host).
   - Run 3 (`task-1236`): **`18 passed (1.1m)`**, exit `0` (all prior tests plus Tests 17 & 18 green).

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Backend tests (`pytest -q`) | **Pass** | `35 passed, 1 skipped, 1 warning in 14.17s` (opt-in live Ollama smoke skipped; Starlette `httpx` deprecation warning persists). |
| Frontend unit/regression (`npm test`) | **Pass** | `25 pass, 0 fail in 827.36ms` — invalid answer keys, duplicate options, citations, `6..0`, arithmetic, separate retry score, local reset. |
| Production build (`npm run build`) | **Pass** | Built cleanly in `227ms` into `frontend/dist/`. |
| Playwright E2E (`npm run test:e2e`) | **Pass** | `18 passed (1.1m)`, exit `0` — Test 17 no-network practice/hint/remediation/retry/reset & Test 18 distinct Generation/Teacher edit statuses. |
| Live Ollama practice generation | **Skipped / Blocked** | Ollama is not installed on this machine; generation path verified with mocked HTTPX transport and Studio route tests. |
| Hindi science reviewer validation | **Skipped / Pending human review** | Original demo practice wording, units, and audio clips still require review by a competent Hindi science reviewer before claiming accuracy. |
| Opt-in Marker+Surya / paid Sarvam / Android TalkBack | **Skipped / Blocked** | Carried over (`C:` `6.08 GB` free; `0 chars / ₹0.00` spent; no physical Android device attached). |

## Open Risks

- **Low host RAM can cause transient E2E webServer drops**: Only `~2.4 GB` free physical RAM was visible during testing; closing heavy apps before running Playwright prevents `Failed to fetch` drops mid-suite.
- **Unverified demo practice content & audio**: `CHAPTER_11_PRACTICE_SET` is `original_demo` (kept separate from evaluation banks) and needs review/recording sign-off by a competent Hindi science reviewer before classroom use.
- **No physical Android TalkBack testing yet**: Radio group focus order, remediation jumps, and MathML/practice interaction remain untested on a real Android phone.
- **Uncommitted edits in working tree**: Changes from the equation-explorer and practice tasks remain uncommitted (nothing auto-committed).
- **Carried-over environment blockers**: `C:` free space (`6.08 GB`), Ollama uninstalled, Marker/Surya uninstalled, Sarvam key unset, Starlette `httpx` deprecation warning.

## Next Step

1. Restart the dev servers if testing in the browser (`http://127.0.0.1:5173`), scroll to **अभ्यास प्रश्न (Practice)**, select a wrong radio choice, click **उत्तर जाँचें**, request a hint, toggle **सरल व्याख्या**, retry with the right choice to confirm first-attempt score stays separate from retries, and press **प्रगति रीसेट करें (साझा फ़ोन)**.
2. In Teacher Studio (when enabled), open the fault demo to see **Teacher edit**, test generating or importing original teacher practice questions, and verify **confirmedPractice** sign-off gates publishing.
3. Share your next prompt when ready.
