// Playwright configuration running an isolated FastAPI + Vite pair for SparshSTEM smoke tests.
import { defineConfig } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

const frontendDir = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(frontendDir, "..", "backend");
const backendPython =
  process.platform === "win32"
    ? path.join(backendDir, ".venv", "Scripts", "python.exe")
    : path.join(backendDir, ".venv", "bin", "python");

const useSystemChrome = process.env.PW_USE_CHROME !== "0";

export default defineConfig({
  testDir: frontendDir,
  testMatch: "e2e.spec.js",
  timeout: 30000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:5174",
    trace: "retain-on-failure",
    ...(useSystemChrome ? { channel: "chrome" } : {}),
  },
  webServer: [
    {
      command: `"${backendPython}" -m uvicorn main:app --host 127.0.0.1 --port 8010`,
      cwd: backendDir,
      url: "http://127.0.0.1:8010/api/health",
      reuseExistingServer: false,
      timeout: 60000,
    },
    {
      command: "npm run dev -- --host 127.0.0.1 --port 5174 --strictPort",
      cwd: frontendDir,
      env: {
        ...process.env,
        SPARSH_API_TARGET: "http://127.0.0.1:8010",
      },
      url: "http://127.0.0.1:5174",
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
