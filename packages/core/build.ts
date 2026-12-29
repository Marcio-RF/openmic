import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { esmBundle, quickjsBundle } from "./bundles.ts";
import { writeExpandedCases } from "./test/expand-cases.ts";

const cases = (directory: string) =>
  fileURLToPath(new URL(directory, import.meta.url));

// For the runners that are not in TypeScript.
writeExpandedCases(cases("cases"), cases("dist/cases"));
await Promise.all([build(esmBundle), build(quickjsBundle)]);
