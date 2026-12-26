// Playwright configuration running an isolated fresh-DB FastAPI + Vite pair for SparshSTEM tests.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const frontendDir = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(frontendDir, "..", "backend");
const backendPython =
  process.platform === "win32"
    ? path.join(backendDir, ".venv", "Scripts", "python.exe")
    : path.join(backendDir, ".venv", "bin", "python");

const useSystemChrome = process.env.PW_USE_CHROME !== "0";

// Start every E2E run with a clean SQLite DB + runtime directory and an ephemeral token.
const e2eRuntimeDir = path.join(backendDir, "runtime", "e2e_run");
fs.rmSync(e2eRuntimeDir, { recursive: true, force: true });
fs.mkdirSync(e2eRuntimeDir, { recursive: true });
const e2eStudioToken =
  process.env.E2E_STUDIO_TOKEN || crypto.randomBytes(24).toString("hex");
process.env.E2E_STUDIO_TOKEN = e2eStudioToken;

export default defineConfig({
  testDir: frontendDir,
  testMatch: "e2e.spec.js",
  timeout: 30000,
  retries: 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:5174",
    trace: "retain-on-failure",
    ...(useSystemChrome ? { channel: "chrome" } : {}),
  },
  webServer: [
    {
      command: `"${backendPython}" -c "import os, uvicorn; from pathlib import Path; from main import create_app; rt = Path(os.environ['E2E_RT']); uvicorn.run(create_app(runtime_dir=rt, db_path=rt / 'sparshstem.db'), host='127.0.0.1', port=8010)"`,
      cwd: backendDir,
      env: {
        ...process.env,
        STUDIO_ENABLED: "1",
        STUDIO_TOKEN: e2eStudioToken,
        E2E_RT: e2eRuntimeDir,
      },
      url: "http://127.0.0.1:8010/api/health",
      reuseExistingServer: false,
      timeout: 60000,
    },
    {
      command: "npm run dev -- --host 127.0.0.1 --port 5174 --strictPort",
      cwd: frontendDir,
      env: {
        PATH: process.env.PATH,
        SYSTEMROOT: process.env.SYSTEMROOT,
        APPDATA: process.env.APPDATA,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        SPARSH_API_TARGET: "http://127.0.0.1:8010",
      },
      url: "http://127.0.0.1:5174",
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
