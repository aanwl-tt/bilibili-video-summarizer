import { build } from "vite";
import { cpSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
const watch = process.argv.includes("--watch");
function finalize() {
  mkdirSync("dist", { recursive: true });
  copyFileSync("manifest.json", "dist/manifest.json");
  cpSync("public", "dist", { recursive: true });
  for (const name of ["sidepanel", "popup"]) {
    const src = resolve("dist/src", name);
    if (existsSync(src))
      cpSync(src, resolve("dist", name), { recursive: true });
  }
}
await build({
  configFile: resolve("vite.config.ts"),
  build: { watch: watch ? {} : null, ...(watch ? { emptyOutDir: false } : {}) },
  plugins: [{ name: "extension-layout", closeBundle: finalize }],
});
await build({
  configFile: resolve("vite.floating.config.ts"),
  build: { watch: watch ? {} : null },
});
if (watch) {
  const { watchFile } = await import("node:fs");
  watchFile("manifest.json", finalize);
  // Icons are small; keep the public assets synchronized during development.
  const { watch: watchFs } = await import("node:fs");
  watchFs("public", { recursive: true }, finalize);
}
