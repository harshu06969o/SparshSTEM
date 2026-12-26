# SparshSTEM

A GHCI 27 Accessible Learning prototype for visually impaired learners in Classes 9–12, starting with **NCERT Class 10 Hindi Science, Chapter 11 (*Vidyut* / विद्युत)**.

The goal is a two-part system: prepare **reviewed** interactive Hindi lessons with local AI assistance, and let Android learners use those lesson packs **offline**.

> Current stage: **Step 03 — Accessible circuit schematic, link-verified navigation, and `backend/checks.py`.** API preserved; textbook single-loop SVG shares one coordinate system with true cell-plate gap, while the semantic HTML list outside the SVG is the primary screen-reader path.

## Project Structure

```text
SparshSTEM/
├── backend/
│   ├── main.py            # FastAPI routes serving /api/health, /api/packs, /api/packs/{id}
│   ├── models.py          # Pydantic v2 versioned pack schema delegating graph/box checks to checks.py
│   ├── checks.py          # Reusable checks for ASCII IDs, self-links, duplicates, boxes, nonfinite values, traversals
│   ├── sample.json        # Original demo single-loop circuit (cell, key, bulb, ammeter)
│   ├── test_app.py        # Pytest regression suite for API, checks.py, and shuffled JSON order
│   └── requirements.txt   # Pinned direct backend dependencies (Python 3.11)
├── frontend/
│   ├── index.html         # Vite HTML entry loading /main.jsx
│   ├── vite.config.js     # React plugin and /api proxy to http://127.0.0.1:8000
│   ├── main.jsx           # React entry point
│   ├── App.jsx            # Accessible Hindi-first shell coordinating API loading and Circuit state
│   ├── Circuit.jsx        # Primary semantic HTML list + synchronized inline SVG with true cell gap
│   ├── circuitLogic.js    # Pure order-independent graph, topology, navigation, and SVG coordinate math
│   ├── api.js             # Fetch helpers with clean error handling for /api endpoints
│   ├── styles.css         # High-contrast ordinary CSS (#F5F7F4, #102F39, #00756F, #F6C765), no remote fonts
│   ├── a11y.test.js       # Node built-in contrast and accessibility invariant regression tests
│   ├── circuit.test.js    # Node regression tests for shuffled order, broken links, loop stop, and cell gap
│   ├── package.json       # Pinned exact React and Vite versions (+ npm test script)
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

The API listens on `http://127.0.0.1:8000`:
- `GET /api/health` — returns `{"status": "ok", "packCount": 1}`
- `GET /api/packs` — returns pack summaries
- `GET /api/packs/vidyut-demo-simple-circuit` — returns the full validated demo pack
- Missing ID returns HTTP `404`

### Frontend Setup (Second Terminal)

The same commands work on Windows, macOS, and Linux:

```bash
cd frontend
npm ci
npm test
npm run build
npm run dev
```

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

3. Later, when testing Qwen3-VL on this `15.61 GB` RAM integrated-GPU laptop, prefer smaller quantized tags first (for example `qwen3-vl:2b` ~1.9 GB weights or `qwen3-vl:4b` ~3.3 GB weights) rather than `qwen3-vl:8b` (~6.2 GB weights), and close heavy background apps first. Do not pull weights until the AI stage.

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
