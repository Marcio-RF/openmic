// The texts that people follow beside the apps. In them, bold and quoted blocks
// (`>`) are only for texts of OpenMic, so that a text that changes in an app is
// noticed here, and not by who follows the steps.
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(root + path, "utf8");

const NOTES = "docs/install-notes.md";
const DOCS = [
  NOTES,
  "README.md",
  ...globSync("docs/roteiro/*.md", { cwd: root }),
];
const TEXTS = [
  ...globSync("apps/windows/src/**/strings.ts", { cwd: root }),
  ...globSync("apps/windows/src/**/*-strings.ts", { cwd: root }),
  ...globSync("apps/android/app/src/main/res/values*/strings.xml", {
    cwd: root,
  }),
  // The tray and the log.
  "apps/windows/src-tauri/src/language.rs",
  "apps/windows/src-tauri/src/log_file.rs",
]
  .map(read)
  // The tests of Rust have the same texts.
  .map((source) => source.replace(/^#\[cfg\(test\)\][\s\S]*/m, ""))
  .join("\n");

/** What stands for a value in the strings of each app. */
const VALUE = String.raw`(?:%\d\$[sd]|\$\{[^}]*\}+|\{[^}]*\})`;

/**
 * In a quote, `…` is any short text, and a number may be a value. Without a mark
 * at its end, it is a whole string, as the name of a button is: a sentence may
 * have the same words.
 */
function isInTheApps(quote: string): boolean {
  const pattern = quote
    .split(/(…|\d+)/)
    .map((part) =>
      part === "…"
        ? "[^\\n]{1,60}?"
        : /^\d+$/.test(part)
          ? `(?:${part}|${VALUE})`
          : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  const isPart = /[.…:?]$/.test(quote);
  return new RegExp(isPart ? pattern : `[">]${pattern}["<]`).test(TEXTS);
}

/** The bold texts and the quoted blocks, out of the code. */
function quotesIn(markdown: string): string[] {
  const text = markdown
    .replace(/^```[\s\S]*?^```/gm, "")
    .replace(/`[^`\n]*`/g, "");
  return [/\*\*(.+?)\*\*/gs, /^ *> (.+)$/gm].flatMap((quote) =>
    [...text.matchAll(quote)].map(([, found = ""]) =>
      found.replace(/\s+/g, " "),
    ),
  );
}

test.each(DOCS)(
  "the texts of the apps in %s are as the apps have them",
  (path) => {
    const quotes = quotesIn(read(path));
    expect(quotes).not.toEqual([]);
    expect(quotes.filter((quote) => !isInTheApps(quote))).toEqual([]);
  },
);

// They are the body of a GitHub Release, where a relative link has no base and
// each line break shows.
test("the install notes read well as the body of a release", () => {
  const notes = read(NOTES);
  const links = [...notes.matchAll(/\]\(([^)]*)\)/g)].map(([, to]) => to);
  expect(links).not.toEqual([]);
  expect(links.filter((to) => !to?.startsWith("https://"))).toEqual([]);

  const lines = notes.split("\n");
  const isParagraph = (line = "") => /^[^\s#\-\d]/.test(line);
  expect(
    lines.filter((line, at) => isParagraph(line) && isParagraph(lines[at + 1])),
  ).toEqual([]);
});
