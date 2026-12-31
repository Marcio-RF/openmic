// Clicks in a section of the settings, in an Edge that nobody sees, and prints the
// text of the section, and what each click changed in it:
//   node apps/windows/scripts/click.ts <clicks.tsx>
//
// The tests render static markup, so no handler runs in them. `dev-check` has the
// documents of the user, where nothing can be changed. Here the core is the real
// one, over documents in memory, and Rust is not there.
//
// The file, which stays out of the repo, is taken as if it were in
// `apps/windows/src`:
//   import { createCore } from "../../../packages/core/src/index";
//   import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "../../../packages/core/test/fakes";
//   import { fill, press, show } from "../scripts/click-page";
//   import { DictionarySection } from "./settings/dictionary/DictionarySection";
//   import { createTermList } from "./settings/dictionary/term-list";
//
//   export default async function clicks() {
//     const clock = new FakeClock("2026-01-02T03:04:05.000Z");
//     const core = createCore({
//       http: new FakeHttp([], clock),
//       storage: new FakeStorage({}),
//       clock,
//       system: new FakeSystem("pt-BR"),
//     });
//     await show(<DictionarySection termList={createTermList(core)} … />);
//     await fill("Grafia correta", "Kaelith");
//     await press("Adicionar");
//   }
//
// It builds the core first, because the sections import what is built.
//
// It fails if the page has an error, or a button or a field is not there. Whether
// the texts are right is for who reads them.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "vite";

const [file] = process.argv.slice(2);
if (!file) throw new Error("Which file has the clicks?");
const clicks = readFileSync(file, "utf8");
const app = join(import.meta.dirname, "..");

const edge = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles]
  .map((folder) => join(folder ?? "", "Microsoft/Edge/Application/msedge.exe"))
  .find((path) => existsSync(path));
if (!edge) throw new Error("Edge is not in this PC.");

const core = spawnSync("pnpm --filter @openmic/core build", {
  cwd: app,
  shell: true,
  encoding: "utf8",
});
if (core.status !== 0)
  throw new Error(`The core did not build.\n${core.stdout}\n${core.stderr}`);

/** These two are not in the disk, at least not there. */
const texts: Record<string, string> = {
  "click-entry.ts": `
    import clicks from "./click-clicks.tsx";
    import { runClicks } from "../scripts/click-page";
    void runClicks(clicks);`,
  "click-clicks.tsx": clicks,
};
const inMemory: Plugin = {
  name: "clicks",
  enforce: "pre",
  resolveId: (id) => {
    const name = Object.keys(texts).find((name) => id.endsWith(name));
    return name && join(app, "src", name).replaceAll("\\", "/");
  },
  load: (id) => texts[id.split("/").at(-1) ?? ""],
};

const folder = mkdtempSync(join(tmpdir(), "openmic-click-"));
try {
  const built = await build({
    root: app,
    configFile: false,
    logLevel: "warn",
    plugins: [inMemory],
    define: { "process.env.NODE_ENV": '"development"' },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: "click-entry.ts",
        formats: ["iife"],
        name: "clicks",
      },
    },
  });
  const [output] = [built].flat();
  const chunk =
    output && "output" in output
      ? output.output.find((one) => one.type === "chunk")
      : undefined;
  if (!chunk) throw new Error("Vite gave no code.");
  const page = join(folder, "click.html");
  const code = chunk.code.replaceAll("</script", "<\\/script");
  writeFileSync(
    page,
    `<!doctype html><meta charset="utf-8"><body><script>${code}</script>`,
  );

  const { stdout, error } = spawnSync(
    edge,
    [
      "--headless",
      "--disable-gpu",
      "--no-first-run",
      `--user-data-dir=${join(folder, "profile")}`,
      // The page has all this time, and Edge does not wait for it to pass.
      "--virtual-time-budget=60000",
      "--dump-dom",
      pathToFileURL(page).href,
    ],
    { encoding: "utf8", timeout: 60_000, maxBuffer: 1024 ** 3 },
  );
  if (error) throw error;
  const result = /data-result="([^"]*)"/.exec(stdout)?.[1];
  if (result === undefined) throw new Error("The clicks did not end.");
  const { printed, errors } = JSON.parse(decodeURIComponent(result)) as {
    printed: string;
    errors: string[];
  };
  console.log(printed);
  for (const one of errors) console.error(`\nERROR: ${one}`);
  if (errors.length > 0) process.exitCode = 1;
} finally {
  // Edge may still have its profile open for a moment.
  rmSync(folder, { recursive: true, force: true, maxRetries: 20 });
}
