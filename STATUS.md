# SparshSTEM Status

Last updated: **2026-12-26**

## Current Stage

**End-to-end immutable versioned publishing connected from Teacher Studio to Learner view.**
All backend tests (`24 passed`), frontend unit/regression tests (`13 passed`), Vite production build (`510ms`), and Playwright E2E tests (`10 passed in 22.2s`, exit `0`) are green. Live local Ollama inference remains **`BLOCKED`** (Ollama not installed on this machine).

## Files Created or Updated

### Backend (`backend/`)
- `backend/store.py` — adds `published_packs`, `published_versions`, and `published_assets` tables inside `sparshstem.db`. `publish_review()` now atomically commits an immutable `vN` public `LessonPack` projection (opaque `pack_<hex>` ID, optional permitted PNG crop staged under ignored `backend/runtime/published/asset_<hex>.png` with SHA-256 verification and atomic rollback cleanup, safe chapter/page/figure citations, zero drafts/notes/prompts/paths/private images). Adds `revert_published_pack_latest()` (repoints `latest_version` without rewriting any version), `list_published_pack_summaries()`, `get_published_pack()`, `list_published_pack_versions()`, and path-traversal-guarded `get_published_asset_bytes()`. Includes `publication` metadata inside `_row_to_detail()` for Studio/Review
- `backend/models.py` — adds `LayoutMode` (`simple_series_loop`, `authorised_raster`, `accessible_list_only`), optional `mediaType`/`sha256`/`version` on `AssetItem`, optional public-safe metadata (`chapter`, `sourcePage`, `printedPage`, `figureRef`, `reviewStatus`, `isOriginalDemo`) on `LessonPack` and `PackSummary`, and `PublishedVersionInfo`. Preserves full `sample.json` compatibility
- `backend/checks.py` — adds optional `require_connected_traversal: bool = True` to `check_graph_and_traversal()` so non-chain unfamiliar diagrams still enforce unique ASCII IDs, valid endpoints, no self-links/duplicates, and complete part coverage without forcing a Hamiltonian chain
- `backend/main.py` — shares `target_runtime`/`target_db` with public read routes even when Studio is disabled; keeps `sample.json` (`original_demo`, `isOriginalDemo=True`) clearly separate ahead of published packs; adds `GET /api/packs/{pack_id}/versions`, `GET /api/packs/{pack_id}/versions/{version}`, and `GET /api/packs/{pack_id}/versions/{version}/assets/{asset_id}` (`X-Content-Type-Options: nosniff`, immutable cache header, exact `media_type`); adds `allowDisplayArtwork` on `POST /api/studio/reviews/{draft_id}/publish` and Bearer-protected `POST /api/studio/packs/{pack_id}/revert`; also moved `save_validated_pdf()` inside `async def upload_pdf` onto `asyncio.to_thread()` so PDF worker subprocesses never block Uvicorn's event loop
- `backend/test_app.py` — added `test_end_to_end_publish_immutable_versions_assets_revert_and_no_leaks` (total `24`): fresh temp DB + real PDF upload/crop + mocked draft → review & rename → publish v1 with artwork & private reviewer note → separate learner-only app (`STUDIO_ENABLED=0`, `/api/studio/reviews` returns `404`; Studio app unauthenticated returns `401`) → verifies zero leak of review note, `docId`, `draftId`, filenames, paths, or prompts → verifies allowlisted PNG asset (`image/png`, `nosniff`, traversal/wrong-version `404`) → rename & publish v2 without artwork (`accessible_list_only`) → verifies v1 immutable vs v2 → reverts latest pointer to v1 while v2 remains intact

### Frontend (`frontend/`)
- `frontend/api.js` — adds `fetchPackVersions`, `fetchPackByIdAndVersion`, and Bearer-protected `revertPublishedPackLatest`
- `frontend/circuitLogic.js` — adds `authorised_raster` mode (only for same-origin allowlisted `/api/packs/.../assets/...` `image/png` assets; rejects remote URLs) and honest `accessible_list_only` fallback without inventing wire routes or substituting `sample.json`
- `frontend/Circuit.jsx` — adds `AuthorisedRasterDiagram` (semantic interactive button overlays, zero invented wires), explicit `"स्थानिक दृश्य उपलब्ध नहीं है"` / `"Spatial view is unavailable"` notice for unsupported visuals, and per-explanation provenance metadata (`chapter`, `PDF page`, `printed page`/`figureRef`, `reviewStatus`, `source`)
- `frontend/App.jsx` — reads public `?pack=<id>&version=<n>` URL params (zero Studio tokens), adds compact lesson pack & version switcher separating Original demo from Reviewed packs, stops stale audio on pack/version switch, refreshes pack list when returning from Studio, and includes connected neighbour names in `buildPartSpeechText()` so renaming a part updates lesson text, neighbours, and spoken text
- `frontend/Review.jsx` — adds optional `allowDisplayArtwork` checkbox (when a crop image exists), displays the **Published Immutable Pack** card with opaque ID, **Open as learner** link (strictly zero token in URL/storage), per-version **Open vN** links, and **Revert latest to vN** buttons
- `frontend/styles.css` — adds styles for `.review-published-card`, `.open-learner-link`, `.pack-switcher-card`, `.explanation-meta`, and `.draft-box-btn-visited`
- `frontend/circuit.test.js` — added test (total `13`) verifying `authorised_raster` overlays with no invented wires, rejection of unsafe remote asset URLs, and `accessible_list_only` fallback
- `frontend/playwright.config.js` — wipes and recreates isolated `backend/runtime/e2e_run` per run with an ephemeral token passed only to Uvicorn and Node test runner (never Vite or `VITE_*`), `workers: 1`
- `frontend/e2e.spec.js` — added Test 10 (total `10`): real PDF upload + real `pypdfium2` crop + real Ollama availability check (`503` while uninstalled) + fresh SQLite review → rename for v1 + publish v1 with artwork → second fresh `browser.newContext()` with zero credentials confirms `/api/studio/reviews` returns `401`, verifies authorised raster (zero `svg.diagram-svg`), traces connection to renamed neighbour, checks mocked speech text contains renamed part, verifies explanation metadata (`अध्याय 11: विद्युत`, `PDF पृष्ठ 1`, `11.1`, `reviewed_pack`) → publishes v2 without artwork → confirms v1 immutable vs v2 (`स्थानिक दृश्य उपलब्ध नहीं है`) → reverts latest pointer to v1 while v2 remains intact

### Root Docs
- `README.md` — updated stage banner, public version/asset API list, and plain-English explanations of immutable versioned packs, opaque IDs, allowlisted assets, pointer revert, and unfamiliar diagram rendering
- `STATUS.md` — updated with exact test/build results, earliest working GenAI walkthrough record, open risks, and next step

## Earliest Working GenAI Walkthrough Record

- **Date:** `2026-12-26`
- **Real PDF → Crop → SQLite Review → Immutable Publish → Unauthenticated Learner → v2 → Revert:** **Working end-to-end** (verified in `backend/test_app.py` Test 24 and `frontend/e2e.spec.js` Test 10 against a fresh SQLite DB and real `pypdfium2` crop).
- **Live local Ollama (`qwen3-vl:2b`) step:** **`BLOCKED`** — `ollama` is not installed on this machine (`POST /api/studio/drafts` honestly returns `503` when unreachable). Draft input in Test 10 used an unreviewed `previously_generated_draft` fixture paired with the real cropped PDF PNG; live AI drafting can be plugged into the exact same workflow as soon as Ollama + `qwen3-vl:2b` are installed on `D:\OllamaModels`.

## Commands Run and Evidence

1. **Pre-change check**
   - `pytest -v` → `23 passed, 1 warning in 7.95s`; `npm test` → `12 pass, 0 fail in 985.42ms` (`task-489`).
2. **Post-change backend, unit, and build (`task-559`)**
   - `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -v` → **`24 passed, 1 warning in 9.90s`**.
   - `Set-Location frontend; npm test` → **`13 pass, 0 fail in 179.73ms`**.
   - `Set-Location frontend; npm run build` → **Pass** (`dist/index.html 0.51 kB`, `dist/assets/index-C8l7tboK.css 16.93 kB`, `dist/assets/index-Df9vVBWS.js 305.91 kB`, `510ms`).
3. **E2E failure caught & fixed**
   - First Playwright run (`task-564`) passed Tests 1–9 and hit `read ECONNRESET` on Test 10's `POST /api/studio/documents` through the Vite dev proxy while `upload_pdf` ran `save_validated_pdf()` synchronously inside `async def`.
   - Direct uvicorn probe succeeded (`200 OK` in `1.62s`), and isolated Test 10 re-run passed (`task-583`, `1 passed in 24.7s`).
   - Moved `save_validated_pdf()` onto `await asyncio.to_thread(...)` in `backend/main.py` so PDF inspection never stalls Uvicorn's event loop.
4. **Final re-verification after fix**
   - `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -v` → **`24 passed, 1 warning in 6.37s`**.
   - `Set-Location frontend; npm run test:e2e` (solo, `task-593`) → **`10 passed (22.2s)`**, exit `0`.

## Verification Status

| Check | Status | Reason / Evidence |
| --- | --- | --- |
| Backend tests (`pytest -v`) | **Pass** | `24 passed, 1 warning in 6.37s` — includes fresh-DB publish v1/v2, zero leakage, allowlisted PNG assets, traversal `404`, pointer revert, and denied teacher routes. |
| Frontend unit/regression (`npm test`) | **Pass** | `13 pass, 0 fail in 179.73ms` — includes `authorised_raster`, unsafe URL rejection, `accessible_list_only`, and Studio/Review security guards. |
| Production build (`npm run build`) | **Pass** | Built cleanly in `510ms` into `frontend/dist/`. |
| Playwright E2E (`npm run test:e2e`) | **Pass** | `10 passed (22.2s)`, exit `0` — real PDF/crop/DB publish v1/v2, unauthenticated second context denied `401`, renamed part in lesson/neighbours/speech, immutable v1 vs v2, and revert. |
| Live local Ollama draft inference | **Blocked** | Ollama is not installed on this machine; `POST /api/studio/drafts` honestly returns `503`. |
| Physical Android TalkBack check | **Skipped** | No physical Android device attached in this environment; verify manually on target phone. |

## Open Risks

- **Live Qwen3-VL inference still blocked**: Pending user consent to install Ollama and pull `qwen3-vl:2b` onto `D:\OllamaModels`.
- **Uncommitted earlier work in working tree**: Modifications from the previous review-editor stage remain uncommitted alongside these changes (never auto-committed).
- **Transient ECONNRESET noted once before `asyncio.to_thread` fix**: Re-run passed 10/10 cleanly; monitor if large multi-page PDF uploads ever stall Vite's dev proxy on Windows loopback.
- **Starlette `1.11.2` deprecation warning on `httpx`**: Carried over.

## Next Step

1. Manually launch FastAPI with `STUDIO_ENABLED=1` and a local `STUDIO_TOKEN`, open **शिक्षक स्टूडियो**, review and publish a pack, click **Open as learner**, verify `/api/studio/reviews` is denied without the token, publish a v2 correction, compare v1 vs v2, and revert latest to v1.
2. Share your next prompt when ready (e.g., installing Ollama for live `qwen3-vl:2b` inference, offline PWA packaging, practice/MathML, or TalkBack field testing).
