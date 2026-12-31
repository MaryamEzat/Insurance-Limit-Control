import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// The build is ONE self-contained dist/index.html (JS, CSS and fonts inlined).
// - Opening it straight from disk works (separate files are blocked by the browser over file://).
// - The published Code App has no asset paths to resolve under its /play/... sub-path.
// - It is also the shape the Phase 3 web resource needs.
export default defineConfig({
  base: "./",
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true })],
  server: { port: 3000, strictPort: true, host: "0.0.0.0", watch: { ignored: ["**/dist/**", "**/plugin/**"] } },
  build: {
    outDir: "dist",
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 2000,
    modulePreload: { polyfill: false },
  },
});
