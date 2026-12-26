// Vite configuration keeping source files flat inside frontend/ and proxying /api to FastAPI.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiTarget = process.env.SPARSH_API_TARGET || "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      // Trailing slash prevents Vite from proxying flat source module /api.js to FastAPI.
      "/api/": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
});
