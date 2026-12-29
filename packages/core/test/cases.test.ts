import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { describe, expect, test } from "vitest";
import { quickjsBundle } from "../bundles.ts";
import * as source from "../src/index";
import { readCases } from "./expand-cases.ts";
import { runCase } from "./run-case";

const directory = fileURLToPath(new URL("../cases/", import.meta.url));
const cases = Object.entries(readCases(directory)).map(([name, coreCase]) => ({
  name,
  coreCase,
}));

describe.each([
  { target: "source", core: source },
  { target: "bundle in a bare context", core: loadQuickjsBundle() },
])("core cases against the $target", ({ core }) => {
  test.each(cases)("$name: $coreCase.description", async ({ coreCase }) => {
    expect(await runCase(core.createCore, coreCase)).toStrictEqual(
      coreCase.expect,
    );
  });
});

/** Runs the bundle where only the language's own globals exist, as in QuickJS. */
function loadQuickjsBundle(): Pick<typeof source, "createCore"> {
  const { outputFiles } = buildSync({ ...quickjsBundle, write: false });
  const script = outputFiles.map((file) => file.text).join("\n");
  return runInNewContext(`${script}\nOpenMicCore`) as typeof source;
}
