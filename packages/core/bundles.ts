import { fileURLToPath } from "node:url";
import type { BuildOptions } from "esbuild";

const shared = {
  absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
  entryPoints: ["src/index.ts"],
  bundle: true,
  platform: "neutral",
  target: "es2023",
} satisfies BuildOptions;

/** One plain script for QuickJS on Android. It defines the global `OpenMicCore`. */
export const quickjsBundle = {
  ...shared,
  format: "iife",
  globalName: "OpenMicCore",
  outfile: "dist/core.quickjs.js",
} satisfies BuildOptions;

/** An ES module for Vite in the Windows app. */
export const esmBundle = {
  ...shared,
  format: "esm",
  outfile: "dist/core.mjs",
} satisfies BuildOptions;
