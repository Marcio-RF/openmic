import type { ImportRefusal, JsonValue, TermInput } from "@openmic/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { createCore } from "../../../packages/core/src/index.ts";
import {
  FakeClock,
  FakeHttp,
  FakeStorage,
  FakeSystem,
} from "../../../packages/core/test/fakes.ts";
import { type Language, LanguageContext } from "../src/language.tsx";
import type { OpenedFile, saveDictionaryFile } from "../src/native.ts";
import { DictionarySection } from "../src/settings/dictionary/DictionarySection.tsx";
import {
  createDictionaryFiles,
  type DictionaryFiles,
} from "../src/settings/dictionary/files.ts";
import { filesStrings } from "../src/settings/dictionary/files-strings.ts";
import {
  createTermList,
  type TermList,
} from "../src/settings/dictionary/term-list.ts";
import { openedFiles } from "./wire.ts";

const kaelith = { spelling: "Kaelith", heardForms: ["caelite"] };

const settled = () => new Promise((resolve) => setTimeout(resolve));

/** The section with the real core, and a user who chooses `opened`. */
async function sectionWith(opened: OpenedFile | null, ...terms: TermInput[]) {
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const storage = new FakeStorage({});
  const core = createCore({
    http: new FakeHttp([], clock),
    storage,
    clock,
    system: new FakeSystem("pt-BR"),
  });
  for (const term of terms) await core.addTerm(term);
  const list = createTermList(core);
  await settled();
  const saveFile = vi.fn<typeof saveDictionaryFile>(() =>
    Promise.resolve(true),
  );
  const openFile = vi.fn(() =>
    opened ? Promise.resolve(opened) : Promise.reject(new Error("gone")),
  );
  const files = createDictionaryFiles({
    core,
    saveFile,
    openFile,
    termList: list,
  });
  return { core, storage, list, files, saveFile, openFile };
}

const opened = (...terms: JsonValue[]): OpenedFile => ({
  kind: "opened",
  content: { format: "openmic-dictionary", version: 1, terms },
});
const term = (spelling: string, ...heardForms: string[]) => ({
  spelling,
  heardForms,
  origin: "manual",
});

function render(
  { list, files }: { list: TermList; files: DictionaryFiles },
  language: Language = "en",
): string {
  return renderToStaticMarkup(
    <LanguageContext value={language}>
      <DictionarySection termList={list} dictionaryFiles={files} />
    </LanguageContext>,
  );
}

const text = (html: string) =>
  html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const isDisabled = (html: string, button: string) =>
  new RegExp(`<button[^>]* disabled=""[^>]*>${button}</button>`).test(html);

describe("the export", () => {
  test("saves the file of the core, and says so", async () => {
    const section = await sectionWith(null, kaelith);
    await section.files.exportFile();
    expect(section.saveFile.mock.calls).toEqual([
      [
        {
          format: "openmic-dictionary",
          version: 1,
          terms: [{ ...kaelith, origin: "manual" }],
        },
      ],
    ]);
    expect(text(render(section))).toContain("Dictionary exported.");
  });

  test("that the user cancels says nothing", async () => {
    const section = await sectionWith(null, kaelith);
    section.saveFile.mockResolvedValue(false);
    await section.files.exportFile();
    expect(section.files.state()).toEqual({ outcome: null, busy: false });
  });

  test("that fails is told", async () => {
    const section = await sectionWith(null, kaelith);
    section.saveFile.mockRejectedValue(null);
    await section.files.exportFile();
    expect(text(render(section))).toContain("could not be saved");
  });

  test("of an empty Dicionário is not offered", async () => {
    expect(isDisabled(render(await sectionWith(null)), "Export…")).toBe(true);
    const filled = await sectionWith(null, kaelith);
    expect(isDisabled(render(filled), "Export…")).toBe(false);
  });
});

describe("the import", () => {
  test("shows the new Termos and what came in, and keeps the draft", async () => {
    const section = await sectionWith(
      opened(
        term("Kaelith", "quei lite"),
        term("Vortana", "casa"),
        term("Bentivar"),
      ),
      kaelith,
    );
    section.list.write({ spelling: "Half wri" });
    await section.files.importFile();
    const html = render(section);
    expect(section.list.state().terms).toHaveLength(3);
    expect(section.list.state().draft.spelling).toBe("Half wri");
    expect(text(html)).toContain(
      "2 new terms were added. 1 term that was already here got misheard forms.",
    );
    expect(text(html)).toContain("1 item of the file was left out:");
    expect(text(html)).toContain(
      "“casa”, a misheard form of “Vortana”: it is a common word",
    );
  });

  test("with nothing new says so", async () => {
    const section = await sectionWith(opened(term("Kaelith")), kaelith);
    await section.files.importFile();
    expect(text(render(section, "pt-BR"))).toContain(
      "Nenhum Termo novo. 1 Termo já existia e não mudou.",
    );
  });

  test.each<[string, OpenedFile | null, string | null]>([
    ["the user cancels", openedFiles.cancelled, null],
    ["Windows does not open", null, "could not be opened"],
    ["is not JSON", openedFiles.notJson, "not an OpenMic dictionary"],
    [
      "is of something else",
      { kind: "opened", content: { version: 1 } },
      "not an OpenMic dictionary",
    ],
    ["is too large", openedFiles.tooLarge, "too large"],
    [
      "a newer app made",
      {
        kind: "opened",
        content: { format: "openmic-dictionary", version: 2 },
      },
      "newer version",
    ],
  ])("of a file that %s changes nothing", async (_, file, message) => {
    const section = await sectionWith(file, kaelith);
    await section.files.importFile();
    expect(section.list.state().terms).toHaveLength(1);
    if (message === null) {
      expect(section.files.state()).toEqual({ outcome: null, busy: false });
    } else {
      expect(text(render(section))).toContain(message);
      expect(text(render(section))).not.toContain("new terms");
    }
  });

  test("that could not be stored is told, and the list stays", async () => {
    const section = await sectionWith(opened(term("Vortana")), kaelith);
    section.storage.write = () => Promise.reject(new Error("disk full"));
    await section.files.importFile();
    expect(section.list.state().terms).toHaveLength(1);
    expect(text(render(section))).toContain("The dictionary is as it was.");
  });

  test("waits for the edit, whose form would replace what comes in", async () => {
    const section = await sectionWith(opened(), kaelith);
    expect(isDisabled(render(section), "Import…")).toBe(false);
    section.list.edit("Kaelith");
    expect(isDisabled(render(section), "Import…")).toBe(true);
    expect(text(render(section))).toContain("first save or cancel the edit");
  });

  test("shows only the first 20 of what was left out, all hidden in the output of dev-check", async () => {
    const forms = Array.from({ length: 23 }, (_, index) => String(index));
    const section = await sectionWith(opened(term("Vortana", ...forms)));
    await section.files.importFile();
    const [, list = ""] = render(section).split('<ul class="refused">');
    expect(list.match(/<li class="dictated">/g)).toHaveLength(20);
    expect(text(list)).toContain("and 3 more.");
    const shown = list.replace(/<li class="dictated">.*?<\/li>/g, "");
    expect(shown).not.toContain("Vortana");
  });
});

test("a second click with a dialog open does nothing", async () => {
  const section = await sectionWith(openedFiles.cancelled, kaelith);
  const { files, openFile, saveFile } = section;
  const first = files.importFile();
  expect(isDisabled(render(section), "Import…")).toBe(true);
  expect(isDisabled(render(section), "Export…")).toBe(true);
  await Promise.all([first, files.importFile(), files.exportFile()]);
  expect(openFile).toHaveBeenCalledOnce();
  expect(saveFile).not.toHaveBeenCalled();
});

test("a reload of the list shows what changed elsewhere, and keeps an edit", async () => {
  const { core, list } = await sectionWith(null, kaelith);
  list.edit("Kaelith");
  list.write({ spelling: "Kaelyth" });
  await core.addTerm({ spelling: "Vortana", heardForms: [] });
  await list.reload();
  expect(list.state()).toMatchObject({
    terms: [kaelith, { spelling: "Vortana" }],
    editing: "Kaelith",
    draft: { spelling: "Kaelyth", heardForms: "caelite" },
  });
});

const refusals: ImportRefusal[] = [
  { spelling: "", refusal: { type: "no-spelling" } },
  {
    spelling: "Vortana",
    refusal: { type: "spelling-is-heard-form", spelling: "Kaelith" },
  },
  {
    spelling: "Vortana",
    refusal: { type: "common-word", heardForm: "casa" },
  },
  {
    spelling: "Vortana",
    refusal: {
      type: "heard-form-taken",
      heardForm: "caelite",
      spelling: "Kaelith",
    },
  },
  { spelling: "Vortana", refusal: { type: "too-long", heardForm: null } },
  { spelling: "Vortana", refusal: { type: "too-long", heardForm: "vorte…" } },
];

test.each(["pt-BR", "en"] as const)(
  "each thing left out has its own message in %s, with the words it is about",
  (language) => {
    const messages = refusals.map((each) => {
      const message = filesStrings[language].refusal(each);
      const { refusal } = each;
      expect(message).toContain(each.spelling);
      if ("spelling" in refusal) expect(message).toContain(refusal.spelling);
      if ("heardForm" in refusal)
        expect(message).toContain(refusal.heardForm ?? "");
      return message;
    });
    expect(new Set(messages).size).toBe(refusals.length);
  },
);
