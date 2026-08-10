import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// GitHub Pages project site needs a non-root base (set VITE_BASE in CI).
const base = process.env.VITE_BASE || "/";

export default defineConfig({
  base,
  plugins: [react()],
  server: {
    port: 5173,
  },
});
