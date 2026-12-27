# SparshSTEM

A GHCI 27 Accessible Learning prototype for visually impaired learners in Classes 9–12, starting with **NCERT Class 10 Hindi Science, Chapter 11 (*Vidyut* / विद्युत)**.

The goal is a two-part system: prepare **reviewed** interactive Hindi lessons with local AI assistance, and let Android learners use those lesson packs **offline**.

> Current stage: **Optional grounded chapter tutor (`backend/tutor.py`, `frontend/Tutor.jsx`) with explicit opt-in, Unicode/alias local retrieval, claim-level citation & number checks, prompt-injection guards, rate limiting, and separate offline approved FAQ.** Backend (`36 passed, 1 skipped`), frontend unit (`26 passed`), production build (`278ms`), and Playwright E2E (`19 passed in 30.5s`, exit `0`) are all green.

## Project Structure

```text
SparshSTEM/
├── backend/
│   ├── main.py            # FastAPI routes for /api/health, /api/packs, and opt-in auth-gated /api/studio
│   ├── models.py          # Pydantic v2 versioned pack schema delegating graph/box checks to checks.py
│   ├── checks.py          # Reusable checks, plain-language field issues, and simple-loop eligibility
│   ├── store.py           # One-DB SQLite review store (parameterized, transactions, rev locks, history)
│   ├── pdf.py             # Bounded isolated pypdfium2 worker, TTL runtime storage, render/crop, OCR honesty check
│   ├── ocr.py             # Optional Marker/Surya subprocess adapter (safe JSON parse, bbox norm, Hindi heuristics)
│   ├── speech.py          # Human Hindi recording import, optional Sarvam Bulbul REST client, dry-run & QA checks
│   ├── ai.py              # Opt-in loopback-only Ollama vision client & CLI smoke tool (no auto fallback)
│   ├── tutor.py           # Optional grounded tutor (Unicode/alias retrieval, citation checks, rate limit)
│   ├── requirements-ocr.txt # Optional isolated OCR dependencies (not installed into backend/.venv)
│   ├── .env.example       # Server-side Ollama & Studio settings template (no VITE_* secrets)
│   ├── sample.json        # Original demo single-loop circuit (cell, key, bulb, ammeter)
│   ├── test_app.py        # Pytest suite for API, checks.py, mocked ai.py, and real Studio PDF worker tests
│   └── requirements.txt   # Pinned direct backend dependencies (Python 3.11)
├── frontend/
│   ├── index.html         # Vite HTML entry loading /main.jsx
│   ├── vite.config.js     # React plugin and /api/ proxy to http://127.0.0.1:8000
│   ├── main.jsx           # React entry point
│   ├── App.jsx            # Accessible Hindi-first shell coordinating lesson view, audio, and Studio link
│   ├── Studio.jsx         # Separate local teacher workspace (memory-only token, PDF crop, text review)
│   ├── Review.jsx         # Accessible human review editor, issue links, fault demo, and gated publish
│   ├── Circuit.jsx        # Primary semantic HTML list + synchronized inline SVG with true cell gap
│   ├── circuitLogic.js    # Pure order-independent graph, topology, navigation, and SVG coordinate math
│   ├── Graph.jsx          # Accessible V–I graph explorer, native HTML table, and Web Audio sonification
│   ├── graphLogic.js      # Pure trend detection, 250–650 Hz y-to-pitch math, and 5 Ω worked example
│   ├── MathStep.jsx       # Offline native MathML equation explorer, tree controls, and Ohm's law check
│   ├── mathLogic.js       # Allowlisted expression trees, traversal, safe MathML, and V/R arithmetic
│   ├── Practice.jsx       # Offline single-question practice (native radios, hints, retry scoring, reset)
│   ├── practiceLogic.js   # Practice validation, trusted arithmetic, remediation links, and local scoring
│   ├── Tutor.jsx          # Optional opt-in grounded tutor with privacy notice and separate offline FAQ
│   ├── api.js             # Fetch helpers for public /api/packs and Bearer-protected /api/studio routes
│   ├── styles.css         # High-contrast ordinary CSS (#F5F7F4, #102F39, #00756F, #F6C765), no remote fonts
│   ├── a11y.test.js       # Node built-in contrast and accessibility invariant regression tests
│   ├── circuit.test.js    # Node regression tests for shuffled order, broken links, loop stop, and cell gap
│   ├── graph.test.js      # Node tests for V–I trend detection, 0.4 A / 2 V readout, and pitch bounds
│   ├── math.test.js       # Node tests for expression trees, MathML safety, division by zero, and glossary
│   ├── practice.test.js   # Node tests for answer keys, duplicate options, citations, math, and retry score
│   ├── tutor.test.js      # Static opt-in, privacy, no-storage, and offline FAQ checks for Tutor.jsx
│   ├── audio.js           # Single playback controller (reviewed local audio first, strict hi-IN fallback)
│   ├── audio.test.js      # Node regression tests for voices, preferences, cancellation, and rapid switching
│   ├── playwright.config.js # Isolated FastAPI (8010) + Vite (5174) Playwright config (system Chrome default)
│   ├── e2e.spec.js        # Browser smoke tests kept separate from the production bundle
│   ├── package.json       # Pinned exact React, Vite, and @playwright/test versions
│   └── package-lock.json  # Commit-ready dependency lockfile
├── AGENTS.md              # Permanent engineering, safety, and workflow rules
├── README.md              # Overview, scope checklist, setup notes, and concept guide
├── STATUS.md              # Current stage, verification evidence, risks, and next step
└── .gitignore             # Excludes venvs, local .env, runtime data, caches, uploads, builds
```

> Generated outputs (`backend/.venv`, `frontend/node_modules`, `frontend/dist`) stay inside their own side and are ignored by Git.

## Quick Start (Two Separate Terminals)

### Backend Setup

**Windows (PowerShell):**

```powershell
# Use existing uv-managed Python 3.11 (include --seed so pip is available in .venv)
uv venv --seed --python 3.11 backend\.venv
cd backend
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pytest -v
.\.venv\Scripts\python.exe -m uvicorn main:app --reload
```

(If you already have Python 3.11 on `PATH` instead of `uv`, replace the first line with `py -3.11 -m venv backend\.venv`.)

**macOS / Linux (bash / zsh):**

```bash
python3.11 -m venv backend/.venv
cd backend
./.venv/bin/python -m pip install -r requirements.txt
./.venv/bin/python -m pytest -v
./.venv/bin/python -m uvicorn main:app --reload
```

Once the backend virtual environment is active, you can also run simply:

```bash
python -m uvicorn main:app --reload
```

#### Optional Local Teacher Studio (Disabled by Default)

`/api/studio/*` routes are **not registered** unless you opt in on your trusted loopback machine (`127.0.0.1`) with a strong server-side secret (`>= 24` chars). This local bearer token is **not** full school authentication:

```powershell
# PowerShell: generate a session token and launch FastAPI with Studio enabled
$env:STUDIO_ENABLED="1"
$env:STUDIO_TOKEN=(.\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_urlsafe(32))")
Write-Host "Copy this local token into Teacher Studio (do not commit or share): $env:STUDIO_TOKEN"
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

Open `http://127.0.0.1:5173`, click **शिक्षक स्टूडियो** in the footer, paste the token into session memory, and select your own locally downloaded copy of the official NCERT Class 10 Hindi *Vidyut* PDF (`https://www.ncert.nic.in/textbook/pdf/jhsc111.pdf` — SparshSTEM never redistributes NCERT PDFs).

The API listens on `http://127.0.0.1:8000`:
- `GET /api/health` — returns `{"status": "ok", "packCount": <demo + published count>}`
- `GET /api/packs` — returns pack summaries (`original_demo` kept separate ahead of published `reviewed_pack` entries)
- `GET /api/packs/{id}` — returns the latest immutable version (for `vidyut-demo-simple-circuit`, returns `sample.json`)
- `GET /api/packs/{id}/versions` — lists immutable published versions (metadata only)
- `GET /api/packs/{id}/versions/{version}` — returns an exact immutable snapshot
- `GET /api/packs/{id}/versions/{version}/assets/{assetId}` — serves only allowlisted published artwork with exact `media_type` and `X-Content-Type-Options: nosniff`
- Missing ID / unknown version / unknown asset returns HTTP `404`

### Frontend Setup (Second Terminal)

The same commands work on Windows, macOS, and Linux:

```bash
cd frontend
npm ci
npm test
npm run build
npm run dev
```

### Browser Smoke Tests (Playwright)

Tests run against an isolated FastAPI (`127.0.0.1:8010`) + Vite (`127.0.0.1:5174`) server pair and stay completely separate from `frontend/dist/`:

```bash
cd frontend
# Run using system Google Chrome (avoids extra disk download on small C: drives):
npm run test:e2e

# Optional: install Playwright's bundled Chromium (note: ~350+ MB download) and run against it:
npx playwright install chromium
PW_USE_CHROME=0 npm run test:e2e   # PowerShell: $env:PW_USE_CHROME="0"; npm run test:e2e
```

On this Windows 11 laptop, Chrome reports two local `hi-IN` voices (`Microsoft Hemant - Hindi (India)` and `Microsoft Kalpana - Hindi (India)`). Low-end Android devices may lack an offline `hi-IN` voice until downloaded in Android Speech Services; in that case the UI disables speech playback cleanly and keeps the full Hindi transcript visible.

Open `http://127.0.0.1:5173` in a browser. Vite proxies `/api/*` requests to `http://127.0.0.1:8000`, so stop the backend server and click **Retry** in the UI to verify the real failure/recovery state.

## Planned Scope Checklist

- [ ] Reviewed multimodal diagram maps
- [ ] Local Qwen3-VL via Ollama
- [ ] PDF / Marker / Surya extraction pipeline
- [ ] Hindi speech
- [ ] Touch and TalkBack navigation
- [ ] Optional vibration cues
- [ ] Switch experiment (interactive circuit activity)
- [ ] Sonified graph (audio representation of trends)
- [ ] MathML formulas
- [ ] Practice questions and feedback
- [ ] Optional grounded tutor (offline-safe fallback when AI is unavailable)
- [ ] Offline PWA for Android learners
- [ ] Responsible data handling (local-only school data, explicit provenance)
- [ ] Paired evaluation (transparent, non-fabricated test records)

## Data Provenance Labels

Every lesson item, draft, or test fixture in SparshSTEM must carry one of these labels so learners, reviewers, and evaluators know where it came from:

| Label | Meaning |
| --- | --- |
| Original demo | Hand-authored sample content created for the prototype |
| Live AI draft | Freshly generated output from local AI in the current run |
| Previously generated draft | Saved AI output waiting for human review |
| Reviewed pack | Human-verified lesson pack approved for learner use |
| Simulated test data | Synthetic data used strictly for automated/manual testing |

No AI model may approve its own facts.

## Environment Snapshot (Checked 2026-12-26)

| Tool / Resource | Detected | Notes |
| --- | --- | --- |
| OS | Windows 11 Home Single Language 10.0.26300 (64-bit) | Commands below are for Windows PowerShell |
| Git | `2.52.0.windows.1` | Present; repository not initialized yet |
| Python (default `PATH`) | `3.14.6` | Not the pinned backend version |
| Python via `uv` (`0.13.9`) | `3.11.18` (with `pip 26.3`, SQLite `3.53.1`) | Already installed — use this for `backend/.venv` |
| Node.js | `v24.15.0` | Node 24 LTS (compatible with current Vite) |
| npm | `11.12.1` | Ready for `frontend/` once initialized |
| Ollama | **Not found** | Optional until the local AI stage; see setup below |
| Browsers | Google Chrome `159.0.8154.113`, Microsoft Edge `159.0.4402.78` | Available for manual checks / future UI tests |
| Playwright CLI | Not installed globally | Add locally when UI tests start |
| RAM | `15.61 GB` total (`1.31 GB` free at check time) | Close heavy apps before running local AI models |
| Disk free | `C:` `9.55 GB`, `D:` `142.88 GB`, `E:` `152.00 GB` | Keep model weights off `C:` |
| GPU | Intel(R) Arc(TM) Graphics (integrated) | No discrete VRAM; plan for small quantized models |

### Node.js Recommendation

Node.js **24 LTS** (Maintenance LTS through April 30, 2028) is already installed (`v24.15.0`) and satisfies current Vite requirements (Node `20.19+` or `22.12+`). No Node reinstall is needed.

### Necessary Windows Setup Commands (Do Not Run Yet Until Needed)

Do **not** download model weights or install global Python packages yet. When you are ready for the local AI stage:

1. Install Ollama via `winget` (no administrator account change required for user install):

   ```powershell
   winget install Ollama.Ollama
   ```

2. Because `C:` only has `9.55 GB` free, point Ollama model storage to `D:` **before** pulling any weights:

   - Quit Ollama from the Windows system tray if it auto-started.
   - Set user environment variable `OLLAMA_MODELS` to `D:\OllamaModels` (via **Edit environment variables for your account**, or run `[Environment]::SetEnvironmentVariable("OLLAMA_MODELS", "D:\OllamaModels", "User")`), then reopen Ollama from the Start menu.

3. Later, when testing Qwen3-VL on this `15.61 GB` RAM integrated-GPU laptop, prefer smaller quantized tags first (for example `qwen3-vl:2b` ~1.9 GB weights or `qwen3-vl:4b` ~3.3 GB weights) rather than `qwen3-vl:8b` (~6.2 GB weights), and close heavy background apps first. Confirm before pulling weights:

   ```powershell
   ollama pull qwen3-vl:2b     # ~1.9 GB — recommended constrained-laptop baseline
   # or:
   ollama pull qwen3-vl:4b     # ~3.3 GB — optional if >= 6-8 GB RAM is free
   ollama list                 # confirm installed tag and size
   ollama --version
   ```

   Once installed and pulled, run the opt-in CLI smoke check with two distinct local PNG drawings:

   ```powershell
   cd backend
   .\.venv\Scripts\python.exe ai.py --image path\to\demo_circuit.png --compare-image path\to\other_diagram.png --model qwen3-vl:2b --enable-live-ai
   ```

   Schema validity only verifies JSON shape; human scientific comparison against the real drawing is always required.

4. Backend Python `3.11` requires **no global install** because `uv` already has `cpython-3.11.18`. In Stage 1 you will create a project-local environment inside `backend/.venv` (for example `uv venv --python 3.11 backend\.venv`).

## Unfamiliar Concepts Explained

- **`AGENTS.md`**: A plain-Markdown rules file read by coding assistants so architecture limits, privacy rules, and verification steps stay consistent across prompts.
- **`.gitignore` negation (`!.env.example`)**: `.env` and `.env.*` ignore real local secrets (such as `.env`, `.env.local`, `backend/.env`). The leading `!` on `!.env.example` carves out an exception so a safe template file with placeholder names can still be committed.
- **Why no `VITE_*` secrets**: Vite replaces `import.meta.env.VITE_*` values directly inside the JavaScript sent to the browser. Anything prefixed with `VITE_` is public to any learner or visitor, so keys belong on the backend server only.
- **`uv`-managed Python 3.11 vs default `python`**: Running `python` currently launches Python `3.14.6`, which is newer than this project's `3.11` target. Creating `backend/.venv` from `uv`'s existing `3.11.18` isolates the backend without touching global Windows Python settings. Passing `--seed` installs `pip` inside the venv so standard `python -m pip` commands work too (otherwise `uv pip install` is used).
- **Flat ES modules**: Frontend files use standard JavaScript `import` / `export` syntax (`"type": "module"`) in a flat layout inside `frontend/`, making dependencies easy to trace without TypeScript or extra frameworks.
- **`OLLAMA_MODELS`**: An official Ollama environment variable that moves multi-gigabyte model downloads off `C:\Users\<name>\.ollama\models` to a drive with more free space (such as `D:\OllamaModels`).
- **Normalized `[x, y, width, height]` bounding boxes**: Each diagram part stores fractions from `0.0` to `1.0` measured from the top-left corner instead of fixed pixels, so the circuit scales cleanly across phone and desktop screens.
- **`Path(__file__).resolve().parent`**: Finds `sample.json` relative to `main.py` rather than the terminal's current folder, avoiding missing-file bugs when commands are launched from the project root.
- **Pydantic `ConfigDict(extra="forbid")`**: Rejects unexpected keys in JSON lesson packs so typos fail immediately during validation instead of silently disappearing.
- **Vite `/api` dev proxy**: Forwards `/api/*` requests from `http://127.0.0.1:5173` to `http://127.0.0.1:8000` during development, keeping the browser on one origin without temporary CORS hacks.
- **`AbortController` in React `useEffect`**: Cancels superseded fetch requests cleanly (especially in React `StrictMode`, which mounts effects twice in development), preventing stale responses or false error banners.
- **Dedicated `role="status"` (`aria-live="polite"`) region**: Announces only intentional user actions (language change, lesson start, part change, explanation toggle, overview return, retry) instead of re-reading the entire card on every re-render.
- **Boundary focus handling (`pendingFocusRef`)**: If a focused **Previous part** / **Next part** button becomes `disabled` at the first or last part, browsers drop focus to `<body>`. Moving focus to the active part heading (`tabIndex={-1}`) keeps keyboard and screen-reader users anchored in the study area.
- **Double-ring focus indicator + non-colour state**: Combining a `#102F39` outline with an `#F6C765` outer halo keeps focus visible on light and teal controls alike. Selected parts use `aria-current="step"`, bold borders, and text (`चुना गया` / `Selected`) plus `✓` — never colour alone.
- **System Devanagari font stack**: Uses preinstalled OS fonts (`Nirmala UI`, `Noto Sans Devanagari`, `Kohinoor Devanagari`, `Lohit Devanagari`, `system-ui`) with generous line spacing (`1.65`) and zero remote font downloads so shared low-end Android devices load quickly offline.
- **Language-independent ASCII IDs + order-independent routing**: Part and link IDs (`cell_1`, `wire_1`) stay in ASCII regardless of UI language (`hi`/`en`). Both `backend/checks.py` and `frontend/circuitLogic.js` resolve links and traversal via ID maps (`Map` / `dict`) and canonical undirected edge keys (`a::b`), so reordering JSON arrays never alters the learning path.
- **Primary semantic HTML list + `aria-hidden` SVG**: Marking the decorative schematic `aria-hidden="true"` prevents screen readers from announcing every circuit component twice while the ordered HTML list outside the SVG carries all navigation, connected neighbours, and controls without dragging or mouse input.
- **Safe unknown-layout fallback**: Arbitrary or damaged graphs are labeled `unknown_layout` instead of being forced into a series-circuit diagram; uncertain links are omitted cleanly.
- **Visited vs comprehension**: Tracking `visitedIds` records only which parts a learner opened (`देखा गया` / `Visited`), never claiming mastery or understanding.
- **Single playback controller + cancellation token (`playbackToken`)**: Every `playClip()` or `stop()` increments a counter so late `onend` / `onerror` callbacks from cancelled utterances never overwrite the currently active part clip.
- **Strict `hi-IN` voice guard & opt-in narration toggle**: App narration defaults to **OFF** so it never talks over Android TalkBack, never auto-plays when switched on, and refuses to read Hindi text with a non-`hi-IN` voice.
- **Vite proxy trailing slash (`"/api/"`)**: Without the trailing slash, Vite's prefix proxy forwarded `/api.js` to FastAPI (`404`) during dev and E2E runs; `"/api/"` matches only API endpoints while serving `api.js` locally.
- **Hard loopback binding (no user-supplied model URL)**: `backend/ai.py` pins `http://127.0.0.1:11434/api/chat` in code instead of reading an URL from requests or `.env`, preventing accidental exfiltration of school diagrams to cloud servers.
- **Schema validity vs scientific interpretation**: Pydantic confirming `VisionModelOutput` only proves the model returned well-formed JSON with valid normalized boxes. It does **not** verify that a cell, key, bulb, or ammeter was correctly identified or wired — human comparison is always required, and `provenance` is hardcoded to `"live_ai_draft"`.
- **Constant-time token comparison (`hmac.compare_digest`)**: Compares bearer tokens in constant time instead of stopping at the first mismatched character, reducing timing side-channel leaks.
- **Dual PDF upload caps**: FastAPI's native `max_body_size` rejects oversized requests (`413`) before multipart buffering, while chunked streaming inside `upload_pdf` enforces the strict `15 MiB` file limit even if `Content-Length` is missing or spoofed.
- **Isolated `pypdfium2` subprocess (`--worker`)**: PDF parsing and rendering run one page at a time in a separate OS process serialized by a lock with a `30s` timeout so malformed PDFs or slow renders cannot freeze FastAPI threads or stack memory.
- **Letterbox-free normalized cropping**: Measuring pointer drags directly against `img.getBoundingClientRect()` (inside a tight `width: 100%; height: auto` wrapper) keeps `[x, y, width, height]` locked to the real PDF page pixels across window resizes.
- **Draft vs published schemas + 1 bounded repair**: `CircuitDraftContent` is strictly separate from `LessonPack`, forbids extra/approval/HTML/URL fields, requires cited `evidenceRefs` from the server-supplied list, allows at most one repair attempt on invalid structure only, and leaves any previous cached draft intact on timeouts or failures.
- **Inference semaphore (`asyncio.Semaphore(1)`)**: Serializes async calls to local Ollama so low-RAM laptops never stack concurrent vision inferences, and never shows fake progress percentages.
- **SQLite optimistic revision locking (`expectedRevision`)**: `store.py` opens one fresh connection per operation with `BEGIN IMMEDIATE` transactions and refuses stale saves/publishes with `HTTP 409 Conflict`. Any content edit invalidates previous approval, audio, and questions automatically.
- **Rule checks vs visual truth**: Passing topology, unit, and label-consistency checks never proves a diagram matches the textbook page (for example, a line crossing does not prove a junction). Publication requires all 4 explicit human visual-comparison checkboxes.
- **Immutable versioned packs & opaque IDs**: Publishing creates an opaque `pack_<hex>` ID and stores a strictly projected public `LessonPack` snapshot inside `published_versions` inside one atomic `BEGIN IMMEDIATE` transaction. Drafts, review notes, prompts, private raw crops, `sourceDocId`, and local file paths are never exposed on public endpoints.
- **Allowlisted asset serving & pointer revert**: Optional permitted artwork is written to ignored `backend/runtime/published/` under an opaque `asset_<hex>` ID, SHA-256 verified, and bound to `(pack_id, version, asset_id)`. Reverting latest (`POST /api/studio/packs/{id}/revert`) updates only `published_packs.latest_version` without rewriting or deleting any prior version.
- **Honest unfamiliar diagram rendering**: Approved diagrams with permitted artwork render the authorised raster with semantic button overlays (no invented wire routes); unsupported diagrams without permitted artwork or a verified 4-part simple loop display `"स्थानिक दृश्य उपलब्ध नहीं है"` / `"Spatial view is unavailable"` alongside the verified connection list and never substitute `sample.json`.
- **Composite SHA-256 draft cache (`draft_cache`)**: Cached Studio drafts are persisted in SQLite separately from teacher edits (`review_drafts`), keyed canonically by crop PNG SHA-256, NFC/whitespace-normalized context, edition, page, crop box, language, model tag, model digest (or explicit `tag_only`), prompt version (`studio-draft-v1`), and schema version (`draft-1.0`). Storage is bounded (`32` entries / `16 MiB` LRU eviction), and deleting a source PDF removes its cached drafts, private derived PNGs, and unpublished raw crops.
- **Honest generation labels & safe judge disclosure**: Cache hits display **`Previously generated`** with the original timestamp; **`Live generation`** appears only after a successful fresh call. The collapsible judge disclosure shows counts, timings, crop box, teacher-edit flags, and an allowlisted JSON excerpt free of credentials, tokens, doc IDs, filenames, or file paths.
- **Opt-in live Ollama smoke check**: Run `RUN_LIVE_AI_SMOKE=1 .\.venv\Scripts\python.exe -m pytest -k live_ollama_draft_smoke_opt_in` only after installing Ollama and pulling `qwen3-vl:2b`.
- **Optional Marker + Surya OCR adapter (`backend/ocr.py`)**: FastAPI never imports or requires `marker-pdf` or `surya-ocr`. Clicking **Improve extraction** runs `marker_single` inside a bounded, shell-free subprocess (`--output_format json --page_range <0-indexed>`), strips HTML tags safely, normalizes bounding boxes **once** into `[0, 1]`, and displays original native PDF text side by side with OCR text and non-authoritative heuristic flags (`\ufffd`, broken Devanagari, spaced decimals, flattened exponents, missing units). Because `C:` had only `6.08 GB` free when checked, install only after approval with `TORCH_HOME` and `HF_HOME` pointed to `D:`. Verify weight terms on `datalab-to/marker` and `datalab-to/surya` before commercial redistribution.
- **Human-recording fallback & optional Sarvam Bulbul TTS (`backend/speech.py`)**: The app never requires `SARVAM_API_KEY` to start. Teachers can record approved original Hindi clips (`audio/wav`, `audio/mpeg`, `audio/ogg`, `audio/flac`) and import them into private staging via `POST /api/studio/audio/import` using the exact same stable clip IDs (`overview`, `part_<id>`, `dir_<id>`, `equation`, `graph`, `practice_<id>`), technical-word/unit pronunciation QA (`pending_review` → `approved` + `permitted`), SHA-256 verification, and `reviewed_pack` publishing pipeline as optional Sarvam synthesis (`sourceType`: `"human_recording"` vs `"sarvam_bulbul"`). Sarvam's current REST endpoint (`POST https://api.sarvam.ai/text-to-speech`) expects `api-subscription-key`, `language_code: "hi-IN"` (not legacy `target_language_code`), `model` (`bulbul:v3` or `bulbul:v4-flash`), compatible `speaker`, and `output_audio_codec`, returning base64 chunks in `audios[]`. Check account terms and dry-run character estimates before approving any billable call. To add audio to an already-published pack, clone it into a new draft (`POST /api/studio/packs/{id}/clone-draft`) and publish `v(N+1)` so older versions stay immutable.
- **Optional spatial exploration mode (`Circuit.jsx`, `circuitLogic.js`)**: Defaults to **OFF** so TalkBack gestures, pinch-zoom, and normal page scrolling are never hijacked (`touch-action: none` applies strictly inside the opt-in spatial diagram box when turned ON). Pointer math subtracts borders and padding from `getBoundingClientRect()` so normalized `[0, 1]` hits stay accurate under scaling, scrolling, and rotation. Overlaps resolve by reviewed `priority` (then nearest box center, smallest area, stable ID). Announcements are throttled (`450ms`) with duplicate suppression and `pointercancel` cleanup; optional short vibration (`navigator.vibrate`) defaults **OFF** with feature detection and explicit `vibrate(0)` cancellation. Does **not** simulate Braille or claim tactile equivalence. Precise wire tracing activates only when a connection has an approved polyline (`pathApproved: true` with `>= 2` finite `[0, 1]` points).
- **Offline "Predict and try" switch experiment (`Circuit.jsx`, `circuitLogic.js`)**: Runs deterministically on validated one-cell, one-bulb, single-loop series circuits with a real reviewed switch (never invents current magnitudes, refuses short circuits, and refuses branched/broken graphs). Asks `"स्विच खोलने पर बल्ब का क्या होगा?"` with prediction choices and **Skip**, stops path tracing at the open key break, changes both text/speech and the SVG key/bulb drawing, resets cleanly without touching the approved source pack, and offers an explicitly labelled separate **original teaching variant** only if an approved loop has no key.
- **Accessible V–I graph & bounded Web Audio sonification (`Graph.jsx`, `graphLogic.js`, `models.py`)**: Draws the graph locally as an `aria-hidden` inline SVG paired with a native HTML `<table>`, **Previous point**, **Next point**, **Play trend**, **Stop**, **Replay summary**, **Silent mode**, and an optional slider so the trend can be understood with buttons alone. Maps **strictly the vertical (y) value** — never horizontal distance — to `250–650 Hz` sine tones (`450 Hz` midpoint for single-point or zero-range series) with a `0.12` gain cap, `20 ms` attack / `40 ms` release fades, lazy `AudioContext` creation only after a user gesture, and cleanup of oscillators and contexts on stop/unmount. Handles qualitative sketches, single-point, flat/zero-range, missing/non-finite values, and unavailable Web Audio without inventing points. Backend `GraphSection` validates units, provenance, and `slopeDirection` agreement with actual points (`validate_shape_agrees_with_summary`). Keeps the separate `original_demo` 5 Ω worked example (`I` horizontal `[0, 0.2, 0.4, 0.6]` A, `V` vertical `[0, 1, 2, 3]` V) distinct from textbook figures while leaving `sample.json` unchanged (`graph: null`).
- **Safe expression-tree equations & native MathML (`MathStep.jsx`, `mathLogic.js`, `models.py`, `speech.py`)**: Stores `V = I × R`, `I = Q / t`, and a clearly labelled original power example (`P_R = I² × R`, not a copied textbook exponent) as validated allowlisted trees (`equation`, `binary`, `fraction`, `power`, `subscript`, `symbol`, `number`) with strict field rules, max depth `8`, max `40` nodes, unique ASCII IDs, and zero raw HTML injection or `eval`. Derives native React MathML JSX (`<math>`, `<mrow>`, `<mfrac>`, `<msup>`, `<msub>`, `<mi>`, `<mn>`, `<mo>`) directly from those nodes alongside a plain-text fallback. **MathJax was intentionally not bundled**: modern Chromium/Edge/Firefox/Safari render native MathML Core offline, whereas adding MathJax would bloat the bundle and disk footprint without an internet CDN. The tree supplies navigation and operator/child order (`enter`, `previous/next sibling`, `return to parent`), while reviewable Hindi audio clips (`equation` plus `eq_<nodeId>` targets in `speech.py`) supply pronunciation (units and pronunciation still need review by a competent Hindi science reviewer). Routes playback through the single shared `audioRef` controller with chosen speed (`0.75×`–`1.5×`), zero auto-play over TalkBack, and honest offline/no-voice fallbacks. Includes deterministic Ohm's law arithmetic prefilled with `6 V / 3 Ω = 2 A` that handles `0 Ω` (division by zero), negative resistance, empty, and non-finite inputs safely.
- **Accessible offline practice & teacher drafting (`Practice.jsx`, `practiceLogic.js`, `ai.py`, `checks.py`, `Review.jsx`)**: Keeps practice strictly separate from evaluation question banks (`bank: "practice"`), with **one question at a time**, native `<input type="radio">` options, a separate **Check answer** button, zero countdown timers, hints, **standard / simple** explanation toggle, concept replay, and remediation pointers linking wrong answers to the relevant circuit component, V–I graph point, or equation term before an equivalent practice item. Tracks **first-attempt score separately from retries** in voluntary local-only `localStorage` with a shared-phone **Reset** button (no accounts, ranking, or diagnostic labels). In Teacher Studio, `generate_practice_draft()` uses the same loopback Ollama model with reviewed evidence IDs only, rejects duplicate choices, invalid answer keys, unsupported citations, malformed numbers (such as `6..0`), and bad arithmetic via trusted code (`verify_practice_arithmetic`), allows importing/editing original teacher questions when generation fails, displays distinct **Generation**, **Teacher edit**, and **Student view** status chips, and gates publishing on explicit `confirmedPractice` human sign-off.
- **Optional grounded chapter tutor (`backend/tutor.py`, `frontend/Tutor.jsx`)**: Public `POST /api/tutor` accepts only a bounded typed question (`<= 280` chars), `packId`, and exact integer `version` after explicit learner opt-in — never logs or persists questions, warns against entering personal details, enforces a small rolling in-memory rate limit (`6` requests / `60s`), and runs independently via `AbortController` so reading is never blocked. Retrieves page-linked passages and graph facts locally with NFC Unicode normalization, bilingual Hindi/English glossary aliases, and explicit term matching (no vector DB or external browsing). Returns honest Hindi unavailable responses with suggested reviewed topics when support is weak; prefers direct approved facts or deterministic `I = V / R` computation for quantities; guards against ignore-chapter / reveal-instructions queries and strips embedded instruction lines inside untrusted excerpts; validates local Qwen `claims` against retrieved evidence IDs, rejecting extra URLs, HTML, and unsupported numbers; labels synthesis honestly as `live_ai_draft` (noting citation matching alone does not prove correctness); and shows **Approved Offline FAQ** separately labelled **`लाइव AI नहीं` / `NOT live AI`** so offline answers are never disguised as live AI.
