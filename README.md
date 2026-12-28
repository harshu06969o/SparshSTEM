# SparshSTEM

A GHCI 27 Accessible Learning prototype for visually impaired learners in Classes 9–12, starting with **NCERT Class 10 Hindi Science, Chapter 11 (*Vidyut* / विद्युत)**.

The goal is a two-part system: prepare **reviewed** interactive Hindi lessons with local AI assistance, and let Android learners use those lesson packs **offline**.

> Current stage: **Final release audit complete (no new feature work).** Verified clean isolated copy (`D:\sparshstem-repro-tmp`, removed), all 38 module headers, zero forbidden packages/Gemini/CORS `*`/unsafe DOM sinks, and `33/33` Bearer-gated `/api/studio/*` HTTP operations (`31` paths). Backend (`43 passed, 1 skipped`), frontend unit (`28 passed`), clean production build (`183ms`), and Playwright E2E (`24 passed in 55.7s`, exit `0`) are all green. No demo video exists yet, and no learner study has been run (`No participant results yet`).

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
│   ├── evaluate.py        # Paired anonymous CSV evaluation analyzer & model-vs-educator accuracy helper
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
│   ├── offline.js         # IndexedDB pack installer, SHA-256 verify, staging swap, blob URLs & SW helper
│   ├── icon-192.png       # Local 192×192 PNG app icon (high-contrast SparshSTEM palette, no CDN)
│   ├── icon-512.png       # Local 512×512 PNG app icon (high-contrast SparshSTEM palette, no CDN)
│   ├── api.js             # Fetch helpers for public /api/packs and Bearer-protected /api/studio routes
│   ├── styles.css         # High-contrast ordinary CSS (#F5F7F4, #102F39, #00756F, #F6C765), no remote fonts
│   ├── a11y.test.js       # Node built-in contrast and accessibility invariant regression tests
│   ├── circuit.test.js    # Node regression tests for shuffled order, broken links, loop stop, and cell gap
│   ├── graph.test.js      # Node tests for V–I trend detection, 0.4 A / 2 V readout, and pitch bounds
│   ├── math.test.js       # Node tests for expression trees, MathML safety, division by zero, and glossary
│   ├── practice.test.js   # Node tests for answer keys, duplicate options, citations, math, and retry score
│   ├── tutor.test.js      # Static opt-in, privacy, no-storage, and offline FAQ checks for Tutor.jsx
│   ├── offline.test.js    # Node tests for PNG dimensions, SHA-256 integrity, teacher-key guard & SW rules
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

### Production Build Served from FastAPI & Android USB Testing

When `frontend/dist/` is built (`npm run build`), FastAPI automatically serves the production app shell, `/manifest.webmanifest`, `/sw.js`, `/icon-192.png`, `/icon-512.png`, and `/assets/*` **after** all `/api/*` routes (unknown `/api/*` routes still return JSON `404` for every HTTP method — never `index.html`):

```powershell
# Terminal 1: build production assets
cd frontend
npm run build

# Terminal 2: serve both API and built PWA from one safe loopback origin
cd backend
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000/` in Chrome, install a pack via **पाठ ऑफ़लाइन सहेजें**, then stop Uvicorn and reload to test offline playback.

**Testing on a real Android phone (USB port forwarding):**
- Browsers only allow **Service Workers** and **`crypto.subtle` (SHA-256)** in a **secure context** (`https://` or `localhost` / `127.0.0.1`). Opening your laptop's LAN IP over plain HTTP (for example `http://192.168.1.10:8000`) is **not** a secure context, so Chrome will refuse to register `/sw.js` and disable SHA-256 verification.
- Connect the Android phone over USB with **USB Debugging** enabled.
- On the laptop, open `chrome://inspect/#devices` in Chrome, click **Port forwarding…**, map device port `8000` → `127.0.0.1:8000`, and enable port forwarding.
- On the Android phone, open `http://localhost:8000/` in Chrome. Because `localhost` is treated as a secure context, `/sw.js` registers cleanly and IndexedDB + SHA-256 work offline after unplugging USB. (For multi-device school Wi-Fi deployments later, put the server behind real HTTPS.)

### Physical Android & TalkBack Test Script (All Results Currently Pending)

Use **no participant names** in any log. Record only: **device model, Android OS version, Chrome version, TalkBack version, system font scale, and per-task issues/timings**.

1. Open the chapter pack via `http://localhost:8000/` (USB port forwarding) and install it via **पाठ ऑफ़लाइन सहेजें**.
2. Start the overview (**पाठ शुरू करें**) and confirm TalkBack announces heading + progress without overlapping narration.
3. Select **एमीटर** from the primary semantic HTML list.
4. Read what connects to **एमीटर** (तार 3 and तार 4 neighbours).
5. Open **Predict and try**, skip or choose a prediction, open the key, and verify lamp-off & broken-path text/speech.
6. Jump to the **5 Ω V–I graph** and step with buttons alone to **`0.4 A, 2 V`** (test Silent mode too).
7. Jump to **Equations**, choose **`I = Q / t`**, enter the fraction, read numerator `Q`, move to denominator `t`, return to parent.
8. Trigger speech playback (if a local `hi-IN` voice exists), then press **बंद करें** and confirm speech stops cleanly.
9. Answer one question in **Practice**, request a hint, retry, and verify first-attempt vs retry scores stay separate.
10. Turn off Wi-Fi/mobile data (and unplug USB), close Chrome completely, reopen `http://localhost:8000/`, and verify the installed pack still works offline.
11. Test **responsiveness on a low-end phone**, **large system font (130%–200%)**, and **Clear this phone** (`इस फ़ोन का पूरा डेटा साफ़ करें`).

### Local-Only Limitations & Consent Steps

- **Local-only prototype**: Studio authoring runs strictly on the presenter's trusted loopback machine (`127.0.0.1`) with a session-memory bearer token (`STUDIO_TOKEN >= 24` chars). This is **not** full multi-user school authentication.
- **No cloud student data**: Never upload student names, recordings, or answers to cloud AI models or the Gemini Developer API. Learner questions sent to the optional grounded tutor are never logged or stored.
- **Consent steps before any pilot/recording**: Obtain informed school/guardian/educator permission before (a) testing with learners, (b) using any local textbook PDF (`jhsc111.pdf`), (c) recording human Hindi audio clips, or (d) authorizing any optional paid TTS call. Use no participant names in test logs.
- **Tool limitation**: Passing `@axe-core/playwright` checks catches common DOM/ARIA defects only — it is **never** a claim of full WCAG or accessibility certification without real TalkBack and human learner sessions.

### Paired Evaluation Pilot Protocol (Targets Only — No Participant Results Yet)

- **Equivalent forms:** A qualified Hindi science educator prepares two equivalent Hindi 10-question forms (**Form A** and **Form B**) with matched circuit, graph, and equation tasks, kept **strictly separate** from normal practice items.
- **Evaluation mode lock:** Turn on the optional local-only **मूल्यांकन मोड** toggle inside `Practice.jsx` (off by default) so **hints and immediate correctness feedback stay disabled** until both conditions finish.
- **Counterbalanced rotation (method AND form):** Rotate across participants using all four pairings:
  1. `PDF A → App B`
  2. `App B → PDF A`
  3. `PDF B → App A`
  4. `App A → PDF B`
- **Comparable conditions:** Keep device class, time limits, quiet setting, and source chapter (`NCERT Class 10 Hindi Science Ch. 11 Vidyut`) comparable across both sessions. Define baseline and app explicitly by `tool` (`baseline_pdf` vs `app`) — **never** by row or session order.
- **Ethics & privacy:** Obtain school permission and informed consent; for minors, obtain **both guardian consent and learner assent**. Collect anonymous codes only (`P01`, `P02`, ...) — no names, emails, or unnecessary recordings. **Never invent a tester.** **Do not treat blindfolded teammates as evidence for visually impaired learners.**
- **Metric definitions & targets only:**
  - `Successful access` = `independent_correct_elements / required_elements_total` (target: **≥ 90%** in the app).
  - `Mean paired quiz gain` = percentage-point difference `(app/10 − baseline/10) × 100` (target: **+20 percentage points** = 2 more correct out of 10, **not** 20% relative).
  - `Median paired time difference` = calculated **strictly** across pairs where **both** conditions completed the matched task; never claim speed at the expense of accuracy.
  - Report **sample size, raw paired counts, failures, assistance, incomparable denominators, and limitations** alongside every summary.
  - Keep **human access** strictly separate from **model draft accuracy** (`evaluate_model_vs_educator_reference()` comparing before edits vs after teacher edits).
- **Local analyzer:** Run `backend/evaluate.py` against a private local CSV stored outside `frontend/dist/` and `backend/` web roots (never commit participant CSVs).

#### Blank Pilot Result Table (`No participant results yet`)

| Participant code | Device class | Order | PDF form | App form | PDF access (raw / %) | App access (raw / %) | PDF quiz (/10) | App quiz (/10) | Gain (pp) | Completed (PDF / App) | Assistance (PDF / App) | Time diff (s, both completed) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| *No participant results yet* | — | — | — | — | — | — | — | — | — | — | — | — |

#### Blank Model Accuracy Table (Separate from Human Access)

| Stage | Reference parts | Matched parts | False parts | Missed parts | Reference edges | False relationships | Missed relationships |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Draft before teacher edits | — | — | — | — | — | — | — |
| After teacher edits | — | — | — | — | — | — | — |

### Multi-School Reuse, Additional Languages & Partnerships

- **Cross-school reuse:** Once a teacher approves and publishes an immutable versioned pack (for example `pack_<id> v1`), other schools using the same chapter edition can install that approved pack directly without re-running OCR or local AI generation.
- **Additional languages:** Translating a pack into another Indian language requires **fresh human science-educator review** of technical terminology and units, **new audio recording/rights clearance**, and **fresh screen-reader/font QA** — never blind machine translation.
- **Partnerships:** **No existing DIKSHA or Sugamya partnerships are claimed.**

### Six GHCI Judging Criteria Mapping

| GHCI Criterion | Actual Screen / Module / Test | Current Evidence or Honest Limitation |
| --- | --- | --- |
| **1. Problem & Accessibility Fit** | Learner shell (`App.jsx`, `Circuit.jsx`, `Graph.jsx`, `MathStep.jsx`, `Practice.jsx`) | Hindi-first, semantic HTML list outside `aria-hidden` SVG, `250–650 Hz` y-to-pitch graph + table, native MathML + plain text, `≥ 48px` targets, E2E Tests 1–6 & 22 (`axe-core` `0` violations). **Limitation:** physical Android TalkBack & learner sessions remain **Pending**. |
| **2. Responsible GenAI & Safety** | `backend/ai.py`, `backend/tutor.py`, `Review.jsx` | Loopback-only Qwen (`qwen3-vl:2b`/`4b`), zero Gemini API, zero cloud student data, strict Pydantic schemas, human sign-off publish gate, citation & number validation, prompt-injection guards, teacher-only evidence export (`test_app.py`). **Limitation:** Ollama is not installed on this dev laptop; live inference was exercised via mocks. |
| **3. Technical Depth & Offline Reliability** | `backend/store.py`, `backend/main.py`, `vite.config.js`, `offline.js` | Single SQLite DB with optimistic locking, immutable versioned packs, SHA-256 + byte-length verification, atomic staged upgrades, content-hashed `sw.js` excluding `/api/*`, FastAPI serving `frontend/dist`, E2E Tests 10, 20 & 21. **Limitation:** real-SW offline test ran in desktop Chrome emulation, not a physical Android phone. |
| **4. Curriculum Alignment & Pedagogical Quality** | `Circuit.jsx` switch experiment, `Graph.jsx` 5 Ω example, `MathStep.jsx`, `Practice.jsx` | Deterministic `Predict and try` open/closed series loop, exact `0.4 A, 2 V` readout, `V = I × R`, `I = Q / t`, labelled original `P_R = I² × R`, hints, simple/standard explanations, separate retry scoring. **Limitation:** authored items are `original_demo` pending Hindi science reviewer sign-off; full `jhsc111.pdf` ingestion requires teacher upload. |
| **5. Measured Impact & Evaluation Rigor** | `backend/evaluate.py`, `Practice.jsx` eval mode, `Review.jsx` evidence export | Paired CSV analyzer keyed by `tool`, counterbalanced Forms A/B protocol, separate human access vs model accuracy, blank pilot table. **Limitation:** **`No participant results yet`** — targets (`≥ 90%` access, `+20 pp` gain) are targets only. |
| **6. Scalability, Cost Honesty & Reuse** | `Review.jsx` cost summary, `Studio.jsx` Coverage Ledger | Metered costs stay `unknown` when unrecorded; `₹50 / 1,000 = ₹0.05` is explicitly labelled illustration-only (review, hosting, distribution, tutoring separate). Immutable packs reuse cleanly across schools. **Limitation:** no DIKSHA/Sugamya partnership; real multi-language QA and HTTPS hosting remain future work. |

### Precise Corrections List for Old Slides (Do Not Claim Unverified Features)

1. **Model stack (Qwen vs Gemini):** Replace any claim of using **Gemini** with **local loopback Qwen3-VL (`qwen3-vl:2b` / `qwen3-vl:4b`) via Ollama** — the Gemini Developer API is explicitly excluded for this student-facing product. Mark live Ollama inference as **pending local install / mocked in automated tests** until actually run on-device.
2. **Confirmed OCR & TTS paths:** Do **not** present Marker/Surya or Sarvam Bulbul as active defaults. State accurately: **pypdfium2** native text extraction works locally; **Marker/Surya** is an optional unbundled adapter (**not installed** here); **human Hindi recording import** is the primary audio path, with **Sarvam Bulbul REST** optional/unconfigured (`0 chars / ₹0.00` spent).
3. **Supported figures & templates:** Do **not** imply arbitrary textbook diagrams automatically become interactive simulations. State accurately: only the validated 4-part simple one-cell series loop enables the switch experiment; unfamiliar approved diagrams render via `authorised_raster` overlays or `accessible_list_only`.
4. **Screenshots:** Use **real captures** from the current running app (`http://127.0.0.1:8000` / `5173`) — clearly label any `original_demo` or `simulated_test_data` screen rather than presenting mockups as live AI textbook output.
5. **Actual offline scope:** Clarify that production PWA offline install, `sw.js` precaching, and stopped-backend reload were verified in **desktop Chrome emulation**, while **physical Android phone + TalkBack** checks remain **Pending**.
6. **Pilot data, cost & partnerships:** Remove any invented participant counts, quotes, percentage gains, paise guarantees, or DIKSHA/Sugamya partnership claims. State **`No participant results yet`**, present `≥ 90%` access and `+20 pp` quiz gain as **targets only**, and label `₹50 / 1,000 = ₹0.05` strictly as an **illustration only** (human review, hosting, distribution, and tutoring separate).

## Clean-Install & Judge Reproducibility Runbook

A reviewer can install and run the **original demo** with **zero paid providers, zero API keys, zero `STUDIO_TOKEN`, and zero Ollama weights**.

### What Must Stay Out of the Repository / Submission Archive

Keep only safe original source files, `sample.json`, `icon-192.png`, `icon-512.png`, `.env.example`, lockfiles, and docs. Never include:
- Model weights (`*.gguf`, `*.safetensors`, Ollama blobs) or `backend/.venv-ocr`
- Real secrets or `.env` files (`STUDIO_TOKEN`, `SARVAM_API_KEY`, any API key)
- Private logs, `backend/runtime/`, `*.db`, `*.sqlite*`, or uploaded/raw third-party NCERT PDFs (`jhsc111.pdf`)
- Real student data or participant CSVs
- Generated folders (`backend/.venv`, `frontend/node_modules`, `frontend/dist`, `test-results`, `playwright-report`)

### Exact Clean-Install Commands

**Windows (PowerShell):**

```powershell
# 1. Clone (or extract clean copy) into an empty directory
git clone https://github.com/harshu06969o/SparshSTEM.git SparshSTEM-check
cd SparshSTEM-check

# 2. Fresh Python 3.11 backend venv + pinned requirements
uv venv --seed --python 3.11 backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# 3. Clean frontend install, unit tests, and production build
Set-Location frontend
npm ci
npm test
npm run build

# 4. Run sample-only app (no paid provider, no STUDIO_TOKEN, no Ollama)
Set-Location ..\backend
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

**macOS / Linux (bash / zsh):**

```bash
git clone https://github.com/harshu06969o/SparshSTEM.git SparshSTEM-check
cd SparshSTEM-check
python3.11 -m venv backend/.venv
./backend/.venv/bin/python -m pip install -r backend/requirements.txt
(cd frontend && npm ci && npm test && npm run build)
(cd backend && ./.venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000)
```

Open `http://127.0.0.1:8000/` to test:
1. **Sample-only mode**: `GET /api/health` → `{"status":"ok","packCount":1}`; `GET /api/packs` lists only `vidyut-demo-simple-circuit` (`original_demo`); `POST /api/studio/documents` returns `404`.
2. **Offline install & stopped-server reopen**: click **पाठ ऑफ़लाइन सहेजें**, stop Uvicorn (`Ctrl+C`), disable network in DevTools, reload `http://127.0.0.1:8000/`, and verify circuit, switch experiment, 5 Ω graph, `V = I × R`, and practice still work.
3. **Browser recovery**: clear site data or open an incognito tab while the server is stopped, confirm the error card appears, restart Uvicorn, and click **दोबारा प्रयास करें**.
4. **Optional Teacher Studio v1 → v2 test**: restart Uvicorn with `STUDIO_ENABLED=1` and a 24+ char `STUDIO_TOKEN`, open **शिक्षक स्टूडियो → Open fault demo (wrong link)**, fix the faulty link, clear unresolved items, publish `v1`, rename a part, publish `v2`, and verify `/api/packs/<packId>/versions/1` remains immutable while `/versions/2` carries the updated label. *(Local Qwen3-VL inference requires installing Ollama and pulling `qwen3-vl:2b` first; otherwise mark live inference skipped/blocked honestly.)*

### Four-Minute Demo Shot List (Actual Software Only)

- **Captions & audio rule:** Burn in or supply accurate English/Hindi captions for all Hindi narration. **Do not** run competing voice tracks simultaneously (turn off screen-reader/narration before speaking, or pause narration during your own voiceover).
- **Honesty rule:** If live Ollama inference is slow, display a real timer / elapsed seconds on screen. Label any cut, speedup, or **`Previously generated`** cache hit explicitly. Never stage mock output as live AI.

| Time | What to Show (Actual Screen / Action) | Narration / Caption Focus |
| --- | --- | --- |
| **0:00–0:25** | Open raw PDF page side-by-side with actual screen-reader behavior (TalkBack or NVDA/Chrome reading flat text vs diagram gap). | State the real problem: Class 10 Hindi *Vidyut* diagrams are opaque in raw PDFs. Show actual behavior, not a dramatization. |
| **0:25–1:15** | Open **शिक्षक स्टूडियो**, select a fresh crop region on your local PDF (or state clearly if using the fault demo because Ollama is not installed on the capture laptop), show actual model tag / elapsed time / structured draft output, then fix a wrong link in `Review.jsx` and sign off. | Explain human-in-the-loop review: model drafts cannot publish themselves; every label, link, and path needs teacher verification. |
| **1:15–2:10** | Switch to the learner view (`पाठ शुरू करें`). Trace the single-loop circuit in Hindi via the primary semantic HTML list (**विद्युत सेल → बंद कुंजी → बल्ब → एमीटर**), inspect neighbours, open **Predict and try**, predict, and toggle the key open/closed. | Highlight true gap in the cell symbol, deterministic open-circuit break, and offline parity with zero mouse dragging. |
| **2:10–2:50** | Jump to the **5 Ω V–I graph**, play trend / step to **`0.4 A, 2 V`**, open **Equations** (`V = I × R`, `I = Q / t`) to navigate numerator/denominator, and answer one **Practice** item with wrong answer → hint → retry. | Point out distinct first-attempt vs retry scoring and native MathML + plain-text fallback. |
| **2:50–3:25** | Show **पाठ ऑफ़लाइन सहेजें** completed, **stop the FastAPI server (`Ctrl+C`)**, disconnect network (DevTools Offline or Airplane mode), close and reopen `http://127.0.0.1:8000/` (or USB-forwarded Android `localhost:8000`). | Note honestly whether this clip was captured in **desktop Chrome emulation** or on a **physical Android phone**. |
| **3:25–4:00** | Open **Teacher-Only Evidence View & Export**, show actual recorded fields vs **`Pending / not measured`**, **`No participant results yet`**, omissions / Coverage Ledger, and **`₹50 / 1,000 = ₹0.05` (illustration only)**. | Close on multi-school reuse, additional-language QA requirements, and zero unverified partnership/score claims. |

### Video Capture Guide (3–5 Min MP4 Under 100 MB) & Media Audit

**Current media audit status (2026-12-28):** **No demo video recording exists yet** in this workspace, and neither `ffmpeg` nor `ffprobe` is installed on this machine.

Recommended capture settings (safe headroom under **100 MB**):
- **Resolution / FPS:** `1280 × 720` (`720p`), `30 fps` (crisp UI & Devanagari text).
- **Video codec / bitrate:** `H.264` (`libx264`), **~2.1 Mb/s** CBR or constrained VBR.
- **Audio codec / bitrate:** `AAC`, mono or stereo, **96 kb/s**, `48 kHz`.
- **Size math:**
  - `4 min (240 s)`: `(2.1 + 0.096) Mb/s × 240 s ÷ 8 ≈ 65.9 MB` (comfortably under `100 MB`).
  - `5 min (300 s)`: `(2.1 + 0.096) Mb/s × 300 s ÷ 8 ≈ 82.4 MB` (still under `100 MB`).

Once you record a file (for example `sparshstem-demo.mp4` kept **outside Git**), verify actual duration, streams, and file size with `ffprobe`:

```powershell
# Optional install if ffprobe is missing: winget install Gyan.FFmpeg
ffprobe -v error -show_entries format=duration,size,bit_rate -show_entries stream=codec_name,codec_type,width,height,bit_rate -of default=noprint_wrappers=1 sparshstem-demo.mp4
```

Confirm: `duration` is between `180` and `300` seconds, `size` is `< 104857600` bytes (`100 MiB`), video is `h264`, audio is `aac`, and captions/Devanagari text remain sharp at 720p.

### Signed-Out Source Repository Access Test & Submission Window

Before submitting on the GHCI portal, open a **signed-out / private browser window** (no GitHub cookies) and verify:
1. `https://github.com/harshu06969o/SparshSTEM` loads HTTP `200` with full README, `backend/`, and `frontend/` visible.
2. Confirm the **latest commit SHA** on GitHub matches your local tested checkpoint (**important gap caught on 2026-12-28:** GitHub `origin/main` is currently public at commit `e0c0136`, while local `HEAD` is `8addf2e` *ahead by 1 commit* plus uncommitted working-tree changes — commit and push manually before the portal deadline).
3. **Clone check in a fresh window:** `git clone https://github.com/harshu06969o/SparshSTEM.git` succeeds without prompting for a password or token.
4. **Portal submission rules (from the supplied portal):**
   - **Team-lead-only upload rule:** Only the **designated team lead** uploads/submits the entry on the portal.
   - **Upload window:** **1–3 January 2027**. Do **not** rely on automatic publishing — verify the final submitted repository link and MP4 manually before closing the window.

## Final Scope & Release Audit Status (Code-Verified 2026-12-28)

Status terms: **Implemented and tested** (code present + automated test passed), **Implemented but unverified** (code present, external tool/device/human check pending), **Partial** (working core subset with stated limit), **Missing** (not built/installed yet).

- [x] **Reviewed multimodal diagram maps** — **Partial** (`Circuit.jsx`, `circuitLogic.js`, `store.py`, `Review.jsx`): semantic list + SVG + `authorised_raster` overlays tested; live Qwen3-VL generation awaits Ollama and educator approval on real NCERT crops.
- [ ] **Local Qwen3-VL via Ollama** — **Implemented but unverified** (`backend/ai.py`, `backend/.env.example`): loopback-only client, strict JSON schemas, cache, and unit mocks pass; **Ollama is not installed** on this machine (`RUN_LIVE_AI_SMOKE` skipped).
- [ ] **PDF / Marker / Surya extraction pipeline** — **Partial** (`backend/pdf.py` native `pypdfium2` worker **Implemented and tested**; `backend/ocr.py` Marker/Surya adapter **Implemented but unverified** — `marker-pdf`/`surya-ocr` not installed, awaiting approval).
- [x] **Hindi speech & offline recordings** — **Partial** (`backend/speech.py`, `frontend/audio.js`): human recording import + QA + playback + strict `hi-IN` fallback **Implemented and tested**; optional Sarvam Bulbul REST unconfigured (`0 chars / ₹0.00` spent); real Android offline `hi-IN` voice check pending.
- [ ] **Touch and TalkBack navigation** — **Partial** (`Circuit.jsx`, `App.jsx`, `@axe-core/playwright`): keyboard, focus, `>= 48px` targets, and `0` serious/critical axe violations tested; **physical Android TalkBack check pending**.
- [ ] **Optional vibration cues** — **Implemented but unverified** (`Circuit.jsx`): feature-detected opt-in `navigator.vibrate`, default OFF, cancel on stop/unmount tested via mocks; real Android motor feel pending.
- [x] **Switch experiment (interactive circuit activity)** — **Implemented and tested** (`Circuit.jsx`, `circuitLogic.js`): deterministic `Predict and try` open/closed simple loop, skip, reset, broken-loop guard (offline-capable).
- [x] **Sonified graph (audio representation of trends)** — **Implemented and tested** (`Graph.jsx`, `graphLogic.js`): 5 Ω V–I example (`0.4 A, 2 V`), native HTML table, `250–650 Hz` y-to-pitch Web Audio, silent mode, button-only controls.
- [x] **MathML formulas** — **Implemented and tested** (`MathStep.jsx`, `mathLogic.js`): safe allowlisted trees (`V = I × R`, `I = Q / t`, original `P_R = I² × R`), native MathML + plain-text fallback, `6 V / 3 Ω = 2 A` check; Hindi science pronunciation sign-off pending.
- [x] **Practice questions and feedback** — **Implemented and tested** (`Practice.jsx`, `practiceLogic.js`, `ai.py`, `checks.py`): single question, native radios, hints, simple/standard explanations, separate first-attempt vs retry scoring, shared-phone reset; evaluation Forms A/B await educator authoring.
- [x] **Optional grounded tutor (offline-safe fallback)** — **Implemented and tested** (`backend/tutor.py`, `frontend/Tutor.jsx`): opt-in, no logging/persistence, rate limit, Unicode/alias retrieval, citation/injection guards, distinct Offline FAQ (`लाइव AI नहीं`); live Qwen synthesis awaits Ollama.
- [x] **Offline PWA for Android learners** — **Partial** (`frontend/vite.config.js`, `frontend/offline.js`, `backend/main.py`): real `sw.js`, IndexedDB SHA-256 staging, atomic `v1`/`v2` swap, cold start offline reload **tested in desktop Chrome emulation**; **physical Android USB test pending**.
- [x] **Responsible data handling** — **Implemented and tested** (`backend/main.py`, `backend/store.py`, `backend/pdf.py`, `frontend/App.jsx`): 33/33 Bearer-gated Studio routes, zero CORS `*`, zero `VITE_*` secrets, zero Gemini API, zero raw HTML sinks, `Clear this phone`, provenance labels.
- [ ] **Paired evaluation & pilot data** — **Partial** (`backend/evaluate.py`, `Practice.jsx` eval mode): analyzer & protocol **Implemented and tested** on synthetic test data only; **`No participant results yet`**.

## Concise File-by-File Walkthrough

### Backend (`backend/` — Python 3.11, FastAPI, Pydantic v2, SQLite)
- `main.py` — Wires public routes (`/api/health`, `/api/packs*`, `/api/tutor`), `33` Bearer-gated `/api/studio/*` routes (`max_body_size` capped), canonical JSON serialization for SHA-256 manifests, and static `frontend/dist` serving after `/api/*`.
- `models.py` — Defines strict versioned Pydantic v2 schemas (`LessonPack`, `Diagram`, `GraphSection`, `EquationSection`, `SectionRef`, `ChapterCoverage`, `PracticeItem`, `PublishedAsset`).
- `checks.py` — Language-independent checks for unique ASCII IDs, normalized `[0, 1]` boxes, undirected edge integrity, broken traversals, simple-loop eligibility, practice arithmetic/malformed numbers (`6..0`), and plain-language field issues.
- `store.py` — Single SQLite database (`sparshstem.db`, one connection per op, `BEGIN IMMEDIATE` transactions, optimistic `expectedRevision` locks) for drafts, edit history, draft cache, chapter queue/ledger, audio staging, immutable `v1`/`v2` packs, pointer revert, and teacher evidence export (`build_teacher_evidence_report()`).
- `pdf.py` — Bounded `pypdfium2` subprocess worker (`<= 15 MiB`, `<= 40` pages, 1 page per render, timeout, rotation handling), random-ID runtime storage outside web root, TTL cleanup, and extraction-quality warnings.
- `ocr.py` — Optional, decoupled Marker/Surya subprocess adapter (`backend/.venv-ocr`), HTML stripping, one-shot bbox normalization, and non-authoritative Hindi heuristic flags (broken Devanagari, `\ufffd`, flattened exponents, missing units).
- `speech.py` — Approved human Hindi audio import (`wav/mp3/ogg/flac`), clip ID extraction (`overview`, `part_*`, `eq_*`, etc.), optional Sarvam Bulbul REST client with dry-run character estimate, SHA-256 verification, and QA review gate.
- `ai.py` — Loopback-only (`http://127.0.0.1:11434/api/chat`) Ollama `qwen3-vl` vision client, `asyncio.Semaphore(1)`, strict draft schema + 1 bounded structural repair, practice drafter, and CLI smoke tool.
- `tutor.py` — Optional grounded chapter tutor: NFC Unicode + bilingual alias retrieval, injection stripping, deterministic `I = V / R` check, claim citation/URL/number checks, `6/60s` rate limit, zero question storage/logging.
- `evaluate.py` — Anonymous paired CSV analyzer keyed explicitly by `tool` (`baseline_pdf` vs `app`), rejecting impossible counts, duplicates, and PII emails, plus separate `evaluate_model_vs_educator_reference()`.
- `sample.json` — Original, non-PDF 4-part single-loop demo circuit (`cell_1`, `key_1`, `bulb_1`, `ammeter_1`, provenance `original_demo`).
- `test_app.py` — Full Pytest regression suite (`44` tests total: `43` run + `1` opt-in live Ollama skip).

### Frontend (`frontend/` — React 19, JavaScript ES Modules, Vite 8, Ordinary CSS)
- `index.html` & `main.jsx` — Clean HTML shell and React `StrictMode` mount (`<div id="root">`).
- `vite.config.js` — Dev `/api/` proxy to `127.0.0.1:8000` plus zero-dependency `sparshOfflinePlugin()` emitting `manifest.webmanifest`, local icons (`icon-192.png`, `icon-512.png`), and content-hashed `sw.js` excluding `/api/*`.
- `api.js` — Thin fetch helpers for public pack endpoints, `/api/tutor`, and Bearer-authenticated Studio endpoints.
- `App.jsx` — Hindi-first learner shell: language switch, skip link, polite `role="status"` announcements, cold-start offline-first loader, section jump bar, `Clear this phone`, and link to Teacher Studio.
- `Circuit.jsx` & `circuitLogic.js` — Primary semantic HTML list outside `aria-hidden` inline SVG (true cell gap), order-independent ID routing, `authorised_raster` overlays, opt-in spatial mode/vibration, and deterministic `Predict and try` switch experiment.
- `Graph.jsx` & `graphLogic.js` — Accessible 5 Ω V–I graph (`I` horizontal, `V` vertical), native HTML table, trend detector, and bounded `250–650 Hz` y-to-pitch Web Audio sonification with Silent mode.
- `MathStep.jsx` & `mathLogic.js` — Allowlisted expression trees (`V = I × R`, `I = Q / t`, original `P_R = I² × R`), native React MathML JSX + plain-text fallback, tree navigation, and `6 V / 3 Ω = 2 A` checker.
- `Practice.jsx` & `practiceLogic.js` — One-question-at-a-time native radios, hints, simple/standard explanations, remediation links, separate first-attempt vs retry scoring, shared-phone reset, and optional local-only Evaluation mode lock.
- `Tutor.jsx` — Explicit opt-in grounded tutor UI with privacy warning and separate **Approved Offline FAQ** (`लाइव AI नहीं` / `NOT live AI`).
- `audio.js` — Single playback controller preferring reviewed local audio clips first, strict `hi-IN` `speechSynthesis` fallback, narration toggle (default OFF), cancellation token preventing stale overlap.
- `offline.js` — IndexedDB (`sparshstem_offline_v1`) installer verifying exact byte lengths + SHA-256, staging upgrades so `v1` survives corrupt `v2`, teacher-key guard, `blob:` URL revocation, and `clearAllOfflineStorage()`.
- `Studio.jsx` — Local memory-only Bearer-token authoring view: PDF upload/crop, OCR compare, draft generation (`Live generation` vs `Previously generated`), Chapter Index & Coverage Ledger, audio staging/dry-run.
- `Review.jsx` — Editable accessible review panel, issue links, revision conflict locks, fault demo loader, 4/5-checkbox publish gate, pointer revert, and Teacher-Only Evidence View & JSON Export.
- `styles.css` — Ordinary high-contrast CSS (`#F5F7F4`, `#102F39`, `#00756F`, `#F6C765`), system Devanagari font stack, `>= 48px` targets, reduced motion, high contrast, zero remote fonts.
- `*.test.js` & `e2e.spec.js` / `playwright.config.js` — `28` Node built-in unit tests and `24` Playwright E2E + `@axe-core/playwright` browser tests isolated from `frontend/dist/`.

## End-to-End Example Path: Tapping **एमीटर (`ammeter_1`)**

1. **Python data preparation & validated evidence:** `backend/sample.json` stores `ammeter_1` with `kind: "ammeter"`, normalized `box: [0.08, 0.64, 0.3, 0.2]`, and undirected links `wire_3` (`bulb_1` ↔ `ammeter_1`) and `wire_4` (`ammeter_1` ↔ `cell_1`). On load, `models.py` + `checks.py` validate unique IDs, box bounds, finite floats, and closed-loop traversal. For teacher-published packs, `store.py` saves an immutable snapshot in `published_versions` and `main.py` serves canonical JSON at `/api/packs/{id}/versions/{v}` plus matching byte length & SHA-256 at `/manifest`.
2. **Offline install & cold start:** Clicking **पाठ ऑफ़लाइन सहेजें** runs `offline.js` to fetch `/manifest`, pack JSON, and any declared clips, verifies byte length and SHA-256 in `crypto.subtle`, rejects private teacher keys, stages data in IndexedDB, and promotes it atomically. On the next offline reopen, `sw.js` serves the app shell and `App.jsx` hydrates the pack directly from IndexedDB (`blob:` URLs revoked on cleanup) without waiting for `/api/health`.
3. **Tap → React state → Accessible readout:** Tapping **एमीटर** in the primary HTML list inside `Circuit.jsx` invokes `onSelectPart("ammeter_1")` in `App.jsx`. `circuitLogic.js` looks up `ammeter_1` and its verified neighbours (`bulb_1`, `cell_1`) by **ID map** (never array position). React updates `selectedPartId`, `visitedIds` (tracking viewed, never mastery), moves `aria-current="step"`, anchors focus safely on boundary transitions, and updates the polite `role="status"` region.
4. **Offline playback:** If the learner enables narration and presses play, `audio.js` increments its cancellation token (`playbackToken`) so any previous clip stops cleanly, prefers a verified reviewed local WAV/MP3 clip matched to `clipId: "part_ammeter_1"`, falls back strictly to an installed `hi-IN` voice only if available, and otherwise leaves the full Hindi transcript (`"एमीटर विद्युत धारा मापता है।"`) visible with honest disabled speech status.

## Ten Short Judge Questions & Factual Answers

1. **Do you use Gemini or send student data to the cloud?** No. Gemini Developer API is excluded. AI drafting and optional tutoring use loopback-only local `qwen3-vl` via Ollama (`http://127.0.0.1:11434`), and learner questions are never logged or stored.
2. **Has live Qwen3-VL inference run on this laptop?** Not yet — `ollama` is not installed on this dev laptop. The loopback client, strict schemas, cache, and repair path are implemented and verified with unit mocks (`RUN_LIVE_AI_SMOKE` is opt-in and skipped).
3. **Can a model publish a lesson directly to students?** No. Draft schemas are strictly separated from `LessonPack`, and publishing requires a human teacher to check off explicit visual-comparison boxes after fixing any validation issues.
4. **What happens if a diagram is unfamiliar or complex?** Only the validated 4-part simple one-cell series loop enables the switch experiment. Unfamiliar approved crops show `authorised_raster` overlays (no invented wire paths) or `"स्थानिक दृश्य उपलब्ध नहीं है"` with the verified connection list.
5. **Does the app still work if AI, Ollama, or the internet is off?** Yes. Reading, circuit exploration, switch experiment, 5 Ω graph sonification, MathML equations, practice, and approved Offline FAQ work with zero network once saved.
6. **Is Marker/Surya or Sarvam Bulbul turned on by default?** No. Native `pypdfium2` text extraction works locally; Marker/Surya is an optional uninstalled adapter (`backend/.venv-ocr`); human Hindi recording import is primary audio, and Sarvam is optional/unconfigured (`0 chars / ₹0.00` spent).
7. **Was offline PWA mode tested on a real Android phone?** Not yet. Full stopped-backend offline reload passed in **desktop Chrome emulation** with a real Service Worker and IndexedDB. Physical Android USB + TalkBack checks are documented and **Pending**.
8. **Does passing `axe-core` mean full accessibility compliance?** No. Automated checks catch common DOM/ARIA errors (and fixed a real `label-content-name-mismatch` defect), but cannot certify TalkBack gestures, Devanagari speech quality, or learner comprehension.
9. **What are your actual pilot study results?** **`No participant results yet.`** The `≥ 90%` independent access rate and `+20 pp` paired quiz gain are **targets only**, not achieved results.
10. **What does a chapter cost per learner, and do you have DIKSHA/Sugamya partnerships?** Unknown metered costs stay **`unknown`**. `₹50 / 1,000 = ₹0.05` is strictly an **illustration only** (human review, hosting, distribution, and tutoring are separate). **No existing DIKSHA or Sugamya partnerships are claimed.**

## Key Limitations & Next Realistic Experiment

- **Limitations:** No real participant data yet; no physical Android + TalkBack test yet; no recorded demo MP4 yet; Ollama, Marker/Surya, and `ffmpeg`/`ffprobe` are not installed on this dev laptop; local Studio token is for a trusted loopback presenter machine (not full school auth); single-chapter prototype scope (`original_demo` plus teacher-imported crops, zero redistributed NCERT PDFs).
- **Next realistic experiment:** Run a small, consented, ethics-approved pilot with **educator-authored equivalent Forms A & B** on a low-end Android phone with TalkBack enabled (USB-forwarded `localhost:8000` or HTTPS), logging device/OS/TalkBack version, independent access against educator-defined required elements, paired quiz scores, assistance, and completed-task times into `backend/evaluate.py` (anonymous CSV only, never blindfolded teammates).

## Truthful Résumé Bullet (No Unmeasured Numbers)

- Built **SparshSTEM**, an offline-first accessible Hindi STEM prototype (Python 3.11 FastAPI, Pydantic v2, SQLite, React/Vite PWA) pairing semantic circuit/graph/MathML exploration, deterministic switch simulations, Web Audio sonification, SHA-256-verified IndexedDB lesson packs, and a Bearer-gated human-review studio for local Qwen3-VL drafts without cloud student data or raw HTML injection.

## Last Stable Rollback Procedure

- **Current Git state (2026-12-28):** GitHub `origin/main` is at `e0c0136` (missing `8addf2e` and uncommitted working-tree changes). Local `HEAD` is `8addf2e` (grounded chapter tutor).
- **Safe non-destructive rollback to last committed checkpoint (`8addf2e`):**
  1. Preserve uncommitted work first: `git stash push -u -m "wip-before-rollback"` (never run `git reset --hard` unless you intentionally discard edits).
  2. Inspect or run `8addf2e`: `git switch --detach 8addf2e`, rebuild `frontend` (`npm ci && npm run build`), and restart Uvicorn.
  3. To return to your saved work later: `git switch main; git stash pop`.
- **Safe rollback of a published lesson pack (no Git needed):** Inside Teacher Studio, click **Revert latest to v1** (`POST /api/studio/packs/{id}/revert`) to move only the `latest_version` pointer back without deleting `v2`.

## Final Release Checklist

- [x] Two flat top-level source folders (`backend/`, `frontend/`), zero empty modules, every module has a one-line purpose header.
- [x] Zero TypeScript, global state libs, UI frameworks, vector DBs, LangChain, Gemini Developer API, `VITE_*` secrets, or raw HTML injection.
- [x] `33/33` `/api/studio/*` HTTP operations (`31` paths) require Bearer auth; disabled Studio returns `404` across methods; zero CORS `*`.
- [x] Clean-copy install verified (`pip`, `npm ci`, `npm run build`, fresh DB, sample-only, recovery, offline SW, `v1` → `v2`, secret scan).
- [ ] Commit local checkpoint and push manually to GitHub (`origin/main` currently lags at `e0c0136`).
- [ ] Record 3–5 min `720p H.264 (~2.1 Mb/s) + AAC 96 kb/s` MP4 under `100 MB` and verify with `ffprobe`.
- [ ] Signed-out incognito browser check of GitHub URL + fresh `git clone`.
- [ ] **Team-lead-only upload** during the **1–3 January 2027** portal window.
- [ ] Physical Android + TalkBack run, Hindi science educator sign-off, and consented pilot study.

## Why Automated Tests Cannot Certify TalkBack or Real Comprehension

Playwright, Node unit tests, Pytest, and `@axe-core/playwright` verify DOM labels, keyboard focus order, contrast ratios, state transitions, API contracts, and SHA-256 integrity. They **cannot** test how Android TalkBack announces Devanagari ligatures and symbols (`Ω`, `I²`, `V = I × R`), whether touch exploration conflicts with OS gestures on a low-end phone, whether the audio pacing feels clear without cognitive overload, or whether visually impaired learners actually understand the circuit or graph better. Only real TalkBack sessions and consented studies with visually impaired learners can establish those outcomes.

## Planned Scope Checklist

*(Superseded by **Final Scope & Release Audit Status** above.)*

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
- **Custom build-time offline PWA plugin (`vite.config.js`, `offline.js`, `main.py`)**: Because Vite `8.4.6` is newer than many third-party PWA plugins' peer ranges, a tiny zero-dependency Vite plugin emits `manifest.webmanifest`, local `192px`/`512px` PNG icons, and a content-hashed `sw.js` listing every emitted shell chunk (zero CDN, zero `/api` caching, zero automatic `skipWaiting()` so active reading sessions never reload unexpectedly). `offline.js` stages immutable versioned pack JSON and declared assets separately inside IndexedDB (`sparshstem_offline_v1`), verifies exact byte lengths and SHA-256 digests via `crypto.subtle` before atomically promoting `installed_packs`, rejects private teacher keys (`studioToken`, `draftId`, `rawPdf`, `reviewNotes`, `sourceDocId`), hydrates assets with `blob:` URLs revoked on cleanup, keeps any prior valid `v1` copy intact if a `v2` upgrade fails, and loads installed packs immediately on cold start without waiting for `/api/health`. `main.py` serializes pack JSON canonically (`model_dump_json()`) in both `/versions/{v}` and `/versions/{v}/manifest` so manifest SHA-256 always matches byte-for-byte.
- **Chapter index, sequential SQLite queue & honest Coverage Ledger (`models.py`, `store.py`, `Studio.jsx`, `App.jsx`)**: Extends pack v1 backwards-compatibly with optional `sections[]` (referencing stable IDs plus each object's own `sourcePage` and `cropBox`) and `coverage` — keeping `sample.json` v1 valid with `sections: null, coverage: null`. Reuses the existing SQLite database (`chapter_jobs` and `chapter_queue_items`) and `published_packs` registry with zero background queue system: teachers run explicit sequential **Process next** (1 heavy item at a time), reuse unchanged reviewed items by `content_hash`, isolate one failed region while retrying/resuming across restarts, and approve separate validated `Diagram`, `GraphSection`, and `EquationSection` payloads. Coverage denominators always come from **educator-defined expected elements** (never model detections alone); partial lessons display **`"अध्याय 11 से चयनित गतिविधियाँ"` / `"Selected activities from Chapter 11"`**. Learners jump directly to sections, listen to the overview, and resume their last opened section locally (`sparshstem.lastSection.v1`) while reusing the existing `Circuit`, `Graph`, `MathStep`, and `Practice` renderers.
