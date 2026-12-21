/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";

// `npm run dev` only. Vite copies public/ once at startup, so this re-emits the manifest on every
// rebuild. It also stamps version_name with a hash of the manifest and background script, which
// tells src/sidepanel/dev-reload.ts when the whole extension has to reload.
function devManifest(): Plugin {
  const path = "public/manifest.json";
  return {
    name: "dev-manifest",
    apply: (_config, env) => env.command === "build" && env.mode === "development",
    buildStart() {
      this.addWatchFile(path);
    },
    async generateBundle(_options, bundle) {
      const source = await this.fs.readFile(path, { encoding: "utf8" });
      const background = bundle["background.js"];
      const code = background?.type === "chunk" ? background.code : "";
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source + code));
      const hash = [...new Uint8Array(digest).slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
      const manifest = JSON.parse(source);
      manifest.version_name = `${manifest.version} dev ${hash}`;
      this.emitFile({ type: "asset", fileName: "manifest.json", source: JSON.stringify(manifest, null, 2) });
    },
  };
}

export default defineConfig({
  plugins: [preact(), devManifest()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        sidepanel: "src/sidepanel/index.html",
        background: "src/background.ts",
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js",
      },
    },
  },
  test: {
    environment: "node",
  },
});
