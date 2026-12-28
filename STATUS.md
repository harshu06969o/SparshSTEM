# SparshSTEM Status

Last updated: **2026-12-28**

## Current Stage

**Final release audit complete (no new feature work; nothing rewritten or published).**
Audited every promised capability directly against final source code, automated tests, and tool availability. Added `test_final_release_audit_invariants` to lock down module purpose headers, zero forbidden stack/Gemini/unsafe-DOM-sink/CORS `*` rules, and `33/33` Bearer-gated `/api/studio/*` HTTP operations (`31` paths).

> **Participant Results:** **No participant results yet.** **Partnerships:** **No existing DIKSHA or Sugamya partnerships.**
> **Demo Video:** **Not recorded yet** (`ffmpeg`/`ffprobe` not installed).
> **Portal Rule (from supplied portal):** **Team-lead-only upload** during the **1–3 January 2027** window.
> **Remote Repo Gap:** GitHub `https://github.com/harshu06969o/SparshSTEM` is **public (`PRIVATE=False`, HTTP `200`)** at **`e0c0136`**, behind local **`8addf2e`** (ahead `1`) **plus uncommitted working-tree edits**. Commit and push manually when ready.

## Files Created or Updated

### Backend (`backend/`)
- `backend/test_app.py` — adds `test_final_release_audit_invariants` verifying AST docstrings on all `11` `.py` modules, one-line comments on all `27` `.js`/`.jsx`/`.css` modules, zero forbidden dependencies/Gemini SDKs, zero `dangerouslySetInnerHTML`/`innerHTML`/`eval`/`VITE_` embeds in runtime JS/JSX, zero `CORSMiddleware`/`allow_origins=["*"]`, and `401` on all **`33/33` `/api/studio/*` OpenAPI HTTP operations (`31` paths)** without Bearer auth.

### Root Docs
- `README.md` — updates stage banner, replaces outdated unchecked checklist with **Final Scope & Release Audit Status**, and adds **Concise File-by-File Walkthrough**, **End-to-End Example Path (`ammeter_1`)**, **10 Short Judge Questions & Factual Answers**, **Key Limitations & Next Realistic Experiment**, **Truthful Résumé Bullet**, **Last Stable Rollback Procedure**, **Final Release Checklist**, and **Why Automated Tests Cannot Certify TalkBack or Real Comprehension**.
- `STATUS.md` — records final audit findings, exact commands, pass/fail/skipped status, open risks, and next step.

## Commands Run and Evidence

1. **Pre-change baseline checks**
   - `frontend`: `npm test` → **`28 pass, 0 fail in 202.4219ms`**.
   - `backend`: `.\.venv\Scripts\python.exe -m pytest -q` → **`42 passed, 1 skipped, 1 warning in 12.86s`**.
2. **Static code audit**
   - Strict flat layout: `backend/` (`15` files) and `frontend/` (`33` files), zero nested source packages, zero empty modules.
   - `38/38` code modules have one-line purpose headers; `0` forbidden packages/Gemini refs; `0` unsafe DOM sinks or `VITE_*` refs in runtime frontend source; `0` `CORSMiddleware`; `0` `logger`/`print` in `tutor.py`/`main.py`; `0` secret values in source/dist (2 bare UI labels referencing env var name `STUDIO_TOKEN`).
   - OpenAPI inspection on FastAPI `0.168.5`: **`31` Studio paths / `33` Studio HTTP operations** (`_IncludedRouter` wrapper discovered during test development and handled cleanly via `openapi()["paths"]`).
3. **Post-change clean build & full suite**
   - Deleted `frontend/dist`, then ran `frontend`: `npm test` → **`28 pass, 0 fail in 234.1715ms`**.
   - `frontend`: `npm run build` (clean from empty `dist/`) → **Pass (`183ms`)**, `dist/assets/index-B6bFYDYD.js 469.18 kB`, `index-BTcJkDBE.css 23.58 kB`.
   - `backend`: `.\.venv\Scripts\python.exe -m pytest -q` (run 1) → `1 failed, 42 passed, 1 skipped` (caught FastAPI `0.168.5` `_IncludedRouter` hiding paths from `app.routes`).
   - `backend`: `.\.venv\Scripts\python.exe -m pytest -q` (run 2 after switching to `audit_app.openapi()["paths"]`) → **`43 passed, 1 skipped, 1 warning in 14.32s`**.
   - `frontend`: `npm run test:e2e` → **`24 passed (55.7s)`**, exit `0`.

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Full backend tests (`pytest -q`) | **Pass** | `43 passed, 1 skipped, 1 warning in 14.32s` (opt-in live Ollama skipped; Starlette `httpx` deprecation warning persists). |
| Frontend unit tests (`npm test`) | **Pass** | `28 pass, 0 fail in 234.1715ms`. |
| Clean production build (`npm run build`) | **Pass** | Built from deleted `frontend/dist` in `183ms`. |
| Playwright E2E (`npm run test:e2e`) | **Pass** | `24 passed (55.7s)`, exit `0`. |
| Clean isolated copy (`D:\sparshstem-repro-tmp`) | **Pass (previous check, deleted)** | Verified fresh venv/`npm ci`/fresh DB/sample-only/recovery/real-SW offline reload/`v1`→`v2`/secret scan. |
| Live Ollama Qwen3-VL / Marker+Surya / Sarvam TTS / `ffmpeg`+`ffprobe` | **Blocked / Skipped / Not installed** | `ollama`, `marker-pdf`/`surya-ocr`, `SARVAM_API_KEY`, `ffmpeg`/`ffprobe` unavailable (`0 chars / ₹0.00` spent). |
| Physical Android TalkBack / Hindi reviewer / Demo MP4 / Pilot study | **Pending / Missing** | No device connected; no video recorded; Forms A/B pending; **`No participant results yet`**. |

## Open Risks

- **GitHub `origin/main` lags at `e0c0136`** (missing local `8addf2e` and uncommitted changes across offline PWA, chapter index, audit fixes, paired evaluation, teacher evidence export, and audit tests/docs).
- **No demo MP4 exists yet**, and `ffmpeg`/`ffprobe` are not installed.
- **No physical Android TalkBack testing or learner pilot study yet** — automated tests (`Playwright`, `axe-core`, `pytest`, `node --test`) cannot certify TalkBack speech or comprehension.
- **Carried-over warnings/limits:** Starlette `httpx` deprecation warning; `pytest` creates Git-ignored `backend/runtime/sparshstem.db` via module-level `app = create_app()`; Studio token is local loopback only (not full school auth).

## Next Step

1. Manually review `git status --short`, commit your local checkpoint, and push `main` to GitHub before verifying in a signed-out browser.
2. Record the 3–5 min `720p H.264 (~2.1 Mb/s) + AAC 96 kb/s` MP4 under `100 MB`, verify with `ffprobe`, and have the **team lead** upload during **1–3 January 2027**.
3. Run the 11-step physical Android TalkBack script, Hindi science educator review, and consented paired pilot before claiming any learner outcomes.
