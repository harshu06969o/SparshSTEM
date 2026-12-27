# SparshSTEM Status

Last updated: **2026-12-27**

## Current Stage

**Optional grounded chapter tutor (`backend/tutor.py`, `frontend/Tutor.jsx`) with explicit opt-in, Unicode/alias local retrieval, claim-level citation & number checks, prompt-injection guards, rate limiting, and separate offline approved FAQ.**
Backend (`36 passed, 1 skipped`), frontend unit (`26 passed`), Vite production build (`278ms`), and Playwright E2E (`19 passed in 30.5s`, exit `0`) are all green.

## Files Created or Updated

### Backend (`backend/`)
- `backend/tutor.py` *(new)* — implements rolling in-memory rate limit (`6` req / `60s`, timestamps only — learner questions are never logged or stored), NFC Unicode normalization + bilingual Hindi/English glossary alias retrieval (no vector DB or external browsing), page-linked passage/graph fact extraction, embedded-instruction line stripping (`sanitize_passage_for_prompt`), prompt-override refusal (`is_prompt_injection_query`), deterministic `I = V / R` handling (with `0 Ω` guard), direct approved fact preference, loopback Qwen synthesis with strict `TutorModelOutput` claims schema, citation allowlist validation, URL/HTML rejection, and unsupported-number rejection.
- `backend/main.py` — adds public `POST /api/tutor` accepting strictly `{ question, packId, version }`, resolving exact immutable version (`404` on unknown pack/version), applying rate limit (`429`), running in `asyncio.to_thread` with finite timeout (`<= 30s`), and mapping AI errors honestly (`503`/`504`/`502`).
- `backend/test_app.py` — adds `test_grounded_tutor_retrieval_citations_injection_version_and_rate_limit` covering `"एमीटर क्या मापता है?"`, outside-chapter unsupported response + suggested topics, deterministic `6 V / 3 Ω = 2 A` + `0 Ω` guard, prompt-override refusal, embedded instruction sanitization, incorrect citation rejection, extra URL rejection, unsupported number rejection, valid `live_ai_draft` synthesis, unknown version (`404`), backend AI unavailability (`503`), and rate limit (`429`).

### Frontend (`frontend/`)
- `frontend/api.js` — adds `askTutorQuestion()` sending only bounded `{ question, packId, version }` with an abort signal.
- `frontend/Tutor.jsx` *(new)* — optional non-blocking tutor panel with explicit opt-in checkbox (default OFF), personal-details privacy warning, `autoComplete="off"`, independent `AbortController` + Cancel button, distinct status badges (`live_ai_draft`, `direct_fact`, `deterministic_fact`, `unsupported`, `refused_injection`, offline error), short source excerpts with page references, suggested reviewed topics, and a visibly separate **Approved Offline FAQ** (`लाइव AI नहीं` / `NOT live AI`).
- `frontend/App.jsx` — imports and renders `<Tutor>` below `<Practice>`, passing active pack and exact resolved version.
- `frontend/styles.css` — adds `.tutor-card`, `.tutor-form`, `.tutor-response-box`, `.tutor-faq-box` (dashed border), `.tutor-faq-badge`, and `.tutor-faq-answer`.
- `frontend/package.json` — adds `tutor.test.js` to the `test` script.
- `frontend/tutor.test.js` *(new)* — verifies explicit opt-in default, `AbortController`, privacy warning, distinct offline FAQ badge, `autoComplete="off"`, zero `localStorage`/`sessionStorage`, zero `dangerouslySetInnerHTML`, zero HTTP URLs, and zero `eval`.
- `frontend/e2e.spec.js` — adds Test 19 verifying disabled input before opt-in, `"एमीटर क्या मापता है?"` citing `part_ammeter_1`, outside-chapter unsupported response + suggested topics, `503` backend unavailability showing honest error + offline FAQ (`लाइव AI नहीं`), and unblocked lesson reading (**पाठ शुरू करें**).

### Root Docs
- `README.md` — updates stage banner, file tree, and plain-English explanation of `backend/tutor.py` and `frontend/Tutor.jsx`.
- `STATUS.md` — records exact commands, pass/fail/skipped status, open risks, and next step.

## Commands Run and Evidence

1. **Pre-change baseline checks**
   - `Set-Location frontend; npm test` → **`25 pass, 0 fail in 259.28ms`**.
   - `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -q` → **`35 passed, 1 skipped, 1 warning in 13.41s`**.
2. **Post-change frontend unit, production build, and backend tests**
   - `Set-Location frontend; npm test` → **`26 pass, 0 fail in 1717.41ms`**.
   - `Set-Location frontend; npm run build` → **Pass (`278ms`)**, `dist/assets/index-BhiRy5wP.js 431.98 kB`, `index-DZq3QHXP.css 23.08 kB`.
   - `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -q` → **`36 passed, 1 skipped, 1 warning in 20.63s`**.
3. **Playwright E2E continuous solo run (`task-1284`)**
   - `Set-Location frontend; npm run test:e2e` → **`19 passed (30.5s)`**, exit `0`.

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Backend tests (`pytest -q`) | **Pass** | `36 passed, 1 skipped, 1 warning in 20.63s` (opt-in live Ollama smoke skipped; Starlette `httpx` deprecation warning persists). |
| Frontend unit/regression (`npm test`) | **Pass** | `26 pass, 0 fail in 1717.41ms` — includes `tutor.test.js` opt-in, privacy, no-storage, and offline FAQ checks. |
| Production build (`npm run build`) | **Pass** | Built cleanly in `278ms` into `frontend/dist/`. |
| Playwright E2E (`npm run test:e2e`) | **Pass** | `19 passed (30.5s)`, exit `0` — Test 19 verifies opt-in, ammeter query, outside chapter, `503` unavailable, offline FAQ, and unblocked reading. |
| Live Ollama tutor synthesis | **Skipped / Blocked** | Ollama is not installed on this machine; synthesis path, citation checks, URL/number rejection, and errors verified via injectable mocks. |
| Hindi science reviewer validation | **Skipped / Pending human review** | Offline FAQ wording, excerpts, and real-world student phrasing still need review by a competent Hindi science reviewer. |
| Opt-in Marker+Surya / paid Sarvam / Android TalkBack | **Skipped / Blocked** | Carried over (`C:` `6.08 GB` free; `0 chars / ₹0.00` spent; no physical Android device attached). |

## Open Risks

- **Citation matching does not prove correctness**: Even when an AI-synthesized claim cites a valid retrieved `evidenceId`, subtle scientific phrasing errors remain possible; human review and visible source excerpts stay mandatory.
- **In-memory rate limit resets on restart**: Rolling limits live in process memory (`6` requests / `60s` per client host) so zero learner data is written to disk.
- **Embedded-instruction filtering is heuristic**: Line stripping plus delimited untrusted prompts lower prompt-injection risk from source passages, though no model-based guard is 100% immune.
- **Docs pending commit**: Only `README.md` and `STATUS.md` are modified in the working tree right now (code files are already clean on `main`).
- **Carried-over environment blockers**: `C:` free space (`6.08 GB`), Ollama uninstalled, Marker/Surya uninstalled, Sarvam key unset, no Android TalkBack device, Starlette `httpx` deprecation warning.

## Next Step

1. Restart the dev servers if testing in the browser (`http://127.0.0.1:5173`), scroll to **वैकल्पिक अध्याय ट्यूटर**, opt in, ask **`एमीटर क्या मापता है?`** and an out-of-chapter question, open an **Approved Offline FAQ** item, and confirm lesson reading works even if the tutor fails.
2. Share your next prompt when ready.
