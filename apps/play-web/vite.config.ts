import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL("./", import.meta.url)),
  base: "./",
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5174 },
  // Worklets must remain separately addressable bundled resources in WKWebView.
  build: { target: "es2022", sourcemap: false, assetsInlineLimit: 0 },
});
