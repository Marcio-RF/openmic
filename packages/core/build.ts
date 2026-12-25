import { build } from "esbuild";
import { esmBundle, quickjsBundle } from "./bundles.ts";

await Promise.all([build(esmBundle), build(quickjsBundle)]);
