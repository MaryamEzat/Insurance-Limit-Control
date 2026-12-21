import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// The UX PROTOTYPE build (npm run build:prototype): the same screens, one self-contained HTML file, dummy data only.
// Two modules are swapped for prototype versions, so the file holds no Dataverse code, no Power Apps SDK, no table
// names and no tenant / environment / solution ids (scripts/build-prototype.mjs checks that and fails if any is found):
//   src/data/index.ts          -> src/prototype/data.ts
//   src/config/environment.ts  -> src/prototype/environment.ts
//   src/config/dataverseTables.ts -> src/prototype/dataverseTables.ts
const root = path.dirname(fileURLToPath(import.meta.url));
const key = (p: string) => p.replace(/\\/g, "/").toLowerCase();
const SWAPS: Record<string, string> = {
  [key(path.resolve(root, "src/data/index.ts"))]: path.resolve(root, "src/prototype/data.ts"),
  [key(path.resolve(root, "src/config/environment.ts"))]: path.resolve(root, "src/prototype/environment.ts"),
  [key(path.resolve(root, "src/config/dataverseTables.ts"))]: path.resolve(root, "src/prototype/dataverseTables.ts"),
};

const prototypeSwap = (): Plugin => ({
  name: "ilc-prototype-swap",
  enforce: "pre",
  async resolveId(source, importer, options) {
    if (!importer || !source.startsWith(".")) return null;
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    return (resolved && SWAPS[key(resolved.id)]) || null;
  },
});

export default defineConfig({
  root,
  base: "./",
  plugins: [prototypeSwap(), react(), viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: "dist-prototype",
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 2000,
    modulePreload: { polyfill: false },
    rollupOptions: { input: path.resolve(root, "prototype.html") },
  },
});
