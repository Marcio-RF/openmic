import { readFile } from "node:fs/promises";

export const CATEGORIES = [
  "informal tone",
  "English terms",
  "numbers and dates",
  "very short",
  "long",
  "free dictation",
  "Dicionário",
  "English only",
  "hesitation",
  "self-correction",
  "request",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** A dictation with a known difficulty. `cases/README.md` says how to add one. */
export interface Case {
  /** Also the name of the audio file, without the extension. */
  id: string;
  category: Category;
  /** The language tag of the system during the dictation. */
  language: string;
  /** Has a question, a request or a number, where no change of meaning passes. */
  critical: boolean;
  /** What the person who judges has to look at. */
  watch: string;
  /** The spellings in the Dicionário during the dictation. */
  terms: string[];
  source:
    | { type: "text"; text: string }
    /** The script says what the audio has. Groq never receives it. */
    | { type: "audio"; script: string };
}

const FIELDS = [
  "id",
  "category",
  "language",
  "critical",
  "watch",
  "terms",
  "text",
  "script",
];

/** The cases of the repository: first the audios, then the texts. */
export async function loadCases(): Promise<Case[]> {
  const files = await Promise.all(
    ["audio.json", "text.json"].map(async (name) => {
      const file = new URL(`../cases/${name}`, import.meta.url);
      return JSON.parse(await readFile(file, "utf8")) as unknown[];
    }),
  );
  return parseCases(files.flat());
}

export function parseCases(values: readonly unknown[]): Case[] {
  const cases = values.map(parseCase);
  const ids = new Set<string>();
  for (const { id } of cases) {
    if (ids.has(id)) throw new Error(`Two cases have the id ${id}`);
    ids.add(id);
  }
  return cases;
}

function parseCase(value: unknown, index: number): Case {
  const fields = Object(value) as Record<string, unknown>;
  const name =
    typeof fields["id"] === "string" ? fields["id"] : `number ${String(index)}`;
  const refuse = (problem: string) => new Error(`Case ${name}: ${problem}`);
  const text = (field: string): string => {
    const found = fields[field];
    if (typeof found !== "string" || found.trim() === "") {
      throw refuse(`${field} is not a text`);
    }
    return found;
  };

  const unknown = Object.keys(fields).find((field) => !FIELDS.includes(field));
  if (unknown !== undefined) throw refuse(`${unknown} is not in the format`);
  const id = text("id");
  if (!/^[a-z0-9-]+$/.test(id)) {
    throw refuse("id has only lowercase letters, digits and hyphens");
  }
  const category = CATEGORIES.find((known) => known === fields["category"]);
  if (category === undefined) throw refuse("category is not a known one");
  const critical = fields["critical"];
  if (typeof critical !== "boolean") throw refuse("critical is not a boolean");
  const terms = fields["terms"] ?? [];
  if (!isTextList(terms)) throw refuse("terms is not a list of texts");
  if ((fields["text"] === undefined) === (fields["script"] === undefined)) {
    throw refuse("give either text or script");
  }

  return {
    id,
    category,
    language: text("language"),
    critical,
    watch: text("watch"),
    terms,
    source:
      fields["text"] === undefined
        ? { type: "audio", script: text("script") }
        : { type: "text", text: text("text") },
  };
}

function isTextList(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}
