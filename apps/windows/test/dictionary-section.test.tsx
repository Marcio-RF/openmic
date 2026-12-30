import type { Core, TermInput, TermRefusal } from "@openmic/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { createCore } from "../../../packages/core/src/index.ts";
import {
  FakeClock,
  FakeHttp,
  FakeStorage,
  FakeSystem,
} from "../../../packages/core/test/fakes.ts";
import { type Language, LanguageContext } from "../src/language.tsx";
import { DictionarySection } from "../src/settings/dictionary/DictionarySection.tsx";
import type { DictionaryFiles } from "../src/settings/dictionary/files.ts";
import { dictionaryStrings } from "../src/settings/dictionary/strings.ts";
import {
  createTermList,
  type TermList,
} from "../src/settings/dictionary/term-list.ts";

const kaelith = { spelling: "Kaelith", heardForms: ["caelite", "kai lite"] };
const openMic = { spelling: "OpenMic", heardForms: [] };

/** The section with the real core, already with these Termos. */
async function sectionWith(...terms: TermInput[]) {
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const storage = new FakeStorage({});
  const core: Core = createCore({
    http: new FakeHttp([], clock),
    storage,
    clock,
    system: new FakeSystem("pt-BR"),
  });
  for (const term of terms) await core.addTerm(term);
  const list = createTermList(core);
  await settled();
  const stored = async () =>
    (await core.dictionary()).map(({ spelling, heardForms }) => ({
      spelling,
      heardForms,
    }));
  return { core, storage, list, stored };
}

const noFiles: DictionaryFiles = {
  state: () => idle,
  subscribe: () => () => undefined,
  exportFile: () => Promise.resolve(),
  importFile: () => Promise.resolve(),
};
const idle = { outcome: null, busy: false };

const settled = () => new Promise((resolve) => setTimeout(resolve));

function render(list: TermList, language: Language = "en"): string {
  return renderToStaticMarkup(
    <LanguageContext value={language}>
      <DictionarySection termList={list} dictionaryFiles={noFiles} />
    </LanguageContext>,
  );
}

const text = (html: string) =>
  html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

const spellings = (html: string) =>
  [...html.matchAll(/<strong[^>]*>([^<]*)/g)].map(([, spelling]) => spelling);

describe("the form", () => {
  test("adds a Termo, with a Forma ouvida in each line, and is empty again", async () => {
    const { list, stored } = await sectionWith();
    list.write({ spelling: "Kaelith" });
    list.write({ heardForms: "caelite\r\n\nkai lite\n" });
    await list.save();
    expect(await stored()).toEqual([kaelith]);
    expect(list.state().draft).toEqual({ spelling: "", heardForms: "" });
    expect(spellings(render(list))).toEqual(["Kaelith"]);
  });

  test("a refused Termo stays in the form, with the reason, until it is right", async () => {
    const { list, stored } = await sectionWith(openMic);
    list.write({ spelling: "Vortana", heardForms: "vortena\ncasa" });
    await list.save();
    expect(await stored()).toEqual([openMic]);
    expect(list.state().draft.heardForms).toBe("vortena\ncasa");
    expect(text(render(list))).toContain("“casa” is a common word");

    list.write({ heardForms: "vortena" });
    await list.save();
    expect(await stored()).toHaveLength(2);
    expect(text(render(list))).not.toContain("common word");
  });

  test("a Termo that could not be stored stays in the form", async () => {
    const { list, storage, stored } = await sectionWith(openMic);
    storage.write = () => Promise.reject(new Error("disk full"));
    list.write({ spelling: "Vortana" });
    await list.save();
    expect(await stored()).toEqual([openMic]);
    expect(list.state().draft.spelling).toBe("Vortana");
    expect(text(render(list))).toContain("could not be saved");
  });

  test("a second click while it saves does nothing", async () => {
    const { list, stored } = await sectionWith();
    list.write({ spelling: "Vortana" });
    await Promise.all([list.save(), list.save()]);
    expect(await stored()).toHaveLength(1);
    expect(list.state().problem).toBeNull();
  });
});

describe("the edit", () => {
  test("starts from the Termo, and changes it", async () => {
    const { list, stored } = await sectionWith(kaelith, openMic);
    list.edit("Kaelith");
    expect(list.state().draft).toEqual({
      spelling: "Kaelith",
      heardForms: "caelite\nkai lite",
    });
    expect(text(render(list))).toContain("Save changes");
    list.write({ spelling: "Kaelyth" });
    await list.save();
    expect(await stored()).toEqual([
      { ...kaelith, spelling: "Kaelyth" },
      openMic,
    ]);
    expect(text(render(list))).not.toContain("Save changes");
  });

  test("a cancelled one changes nothing", async () => {
    const { list, stored } = await sectionWith(kaelith);
    list.edit("Kaelith");
    list.write({ spelling: "Kaelyth" });
    list.cancelEdit();
    expect(list.state().draft).toEqual({ spelling: "", heardForms: "" });
    list.write({ spelling: "OpenMic" });
    await list.save();
    expect(await stored()).toEqual([kaelith, openMic]);
  });

  test("of a Termo that is gone can still be saved as a new one", async () => {
    const { core, list, stored } = await sectionWith(kaelith);
    list.edit("Kaelith");
    await core.removeTerm("Kaelith");
    await list.save();
    expect(text(render(list))).toContain("no longer in the dictionary");
    await list.save();
    expect(await stored()).toEqual([kaelith]);
  });
});

describe("the removal", () => {
  test("takes the Termo out, and out of the form", async () => {
    const { list, stored } = await sectionWith(kaelith, openMic);
    list.edit("Kaelith");
    await list.remove("Kaelith");
    expect(await stored()).toEqual([openMic]);
    expect(spellings(render(list))).toEqual(["OpenMic"]);
    expect(list.state()).toMatchObject({
      editing: null,
      draft: { spelling: "", heardForms: "" },
    });
  });

  test("of another Termo leaves the form as it is", async () => {
    const { list } = await sectionWith(kaelith, openMic);
    list.write({ spelling: "Vorta" });
    await list.remove("Kaelith");
    expect(list.state().draft.spelling).toBe("Vorta");
  });

  test("that is not stored is told, and the Termo stays", async () => {
    const { list, storage } = await sectionWith(kaelith);
    storage.write = () => Promise.reject(new Error("disk full"));
    await list.remove("Kaelith");
    expect(spellings(render(list))).toEqual(["Kaelith"]);
    expect(text(render(list))).toContain("could not be saved");
  });
});

test("the list has all the Termos in alphabetical order, with their Formas ouvidas", async () => {
  const names = ["Vortana", "ábaco", "Kaelith", "zeta"];
  const { list } = await sectionWith(
    ...names.map((spelling) => ({ spelling, heardForms: [] })),
    { spelling: "Bento", heardForms: ["bentu", "vento sul"] },
  );
  const html = render(list, "pt-BR");
  expect(spellings(html)).toEqual([
    "ábaco",
    "Bento",
    "Kaelith",
    "Vortana",
    "zeta",
  ]);
  expect(text(html)).toContain("Formas ouvidas: bentu, vento sul");
  expect(html).toContain('aria-label="Editar Bento"');
  expect(html).toContain('aria-label="Remover Bento"');
});

describe("the Termos aprendidos", () => {
  /** The spellings under each title. */
  const lists = (html: string): Record<string, unknown> =>
    Object.fromEntries(
      html
        .split("<h3>")
        .slice(1)
        .map((part): [string, unknown] => [
          part.split("</h3>")[0] ?? "",
          spellings(part),
        ]),
    );
  const learn = (core: Core, from: string, to: string) =>
    core.observeCorrection({
      insertedText: `Fala com ${from} hoje`,
      fieldTextBefore: `Fala com ${from} hoje`,
      fieldText: `Fala com ${to} hoje`,
    });

  test("come from the newest to the oldest, and are among all the others too", async () => {
    const { core, list } = await sectionWith(openMic);
    await learn(core, "Caelite", "Kaelith");
    await learn(core, "Soraide", "Zoraide");
    await list.reload();
    expect(Object.entries(lists(render(list, "pt-BR")))).toEqual([
      ["Novo Termo", []],
      ["Aprendidos recentemente", ["Zoraide", "Kaelith"]],
      ["Todos os Termos", ["Kaelith", "OpenMic", "Zoraide"]],
      ["Exportar e importar", []],
    ]);
  });

  test("an edited one keeps its place, and a removed one goes away", async () => {
    const { core, list } = await sectionWith();
    await learn(core, "Caelite", "Kaelith");
    await learn(core, "Soraide", "Zoraide");
    await list.reload();
    list.edit("Kaelith");
    list.write({ spelling: "Kaelyth" });
    await list.save();
    const learned = () =>
      lists(render(list, "pt-BR"))["Aprendidos recentemente"];
    expect(learned()).toEqual(["Zoraide", "Kaelyth"]);
    await list.remove("Zoraide");
    expect(learned()).toEqual(["Kaelyth"]);
    expect(
      render(list, "pt-BR").match(/aria-label="Editar Kaelyth"/g),
    ).toHaveLength(2);
    expect(
      render(list, "pt-BR").match(/aria-label="Remover Kaelyth"/g),
    ).toHaveLength(2);
  });

  test("are only the last ten, also after an import with many", async () => {
    const { core, list } = await sectionWith(kaelith);
    const names = "a b c d e f g h i j k l"
      .split(" ")
      .map((letter) => `Vortan${letter}`);
    await core.importDictionary({
      format: "openmic-dictionary",
      version: 1,
      terms: names.map((spelling) => ({
        spelling,
        heardForms: [],
        origin: "learned",
      })),
    });
    await list.reload();
    const shown = lists(render(list, "pt-BR"));
    expect(shown["Aprendidos recentemente"]).toEqual(
      names.toReversed().slice(0, 10),
    );
    expect(shown["Todos os Termos"]).toEqual(["Kaelith", ...names]);
  });

  test("without any, the section says how they come", async () => {
    const { list } = await sectionWith(openMic);
    const html = render(list, "pt-BR");
    expect(lists(html)["Aprendidos recentemente"]).toEqual([]);
    expect(text(html)).toContain("corrige");
  });
});

describe("the reload", () => {
  test("shows what is new, and leaves the form as it is", async () => {
    const { core, list } = await sectionWith(kaelith);
    list.edit("Kaelith");
    list.write({ spelling: "Kaely" });
    await core.addTerm(openMic);
    await list.reload();
    expect(spellings(render(list))).toEqual(["Kaelith", "OpenMic"]);
    expect(list.state()).toMatchObject({
      editing: "Kaelith",
      draft: { spelling: "Kaely", heardForms: "caelite\nkai lite" },
    });
  });

  test("that ends after a change does not hide it", async () => {
    const { core, list } = await sectionWith(kaelith);
    const read = core.dictionary();
    let answer: () => void = () => undefined;
    core.dictionary = () =>
      new Promise((resolve) => {
        answer = () => {
          resolve(read);
        };
      });
    const reload = list.reload();
    await list.remove("Kaelith");
    answer();
    await reload;
    expect(spellings(render(list))).toEqual([]);
  });

  test("that cannot read says so", async () => {
    const { core, list } = await sectionWith(kaelith);
    core.dictionary = () => Promise.reject(new Error("no disk"));
    await list.reload();
    expect(text(render(list))).toContain("could not be read");
  });
});

test("what is of the user in the list is hidden in the output of dev-check", async () => {
  const { core, list } = await sectionWith(kaelith);
  await core.observeCorrection({
    insertedText: "Fala com Soraide hoje",
    fieldTextBefore: "Fala com Soraide hoje",
    fieldText: "Fala com Zoraide hoje",
  });
  await list.reload();
  expect(text(render(list))).toContain("Zoraide");
  const shown = render(list).replace(
    /<(\w+) class="[^"]*\bdictated\b[^"]*">.*?<\/\1>/g,
    "",
  );
  expect(text(shown)).not.toMatch(/Kaelith|caelite|kai lite|Zoraide/);
});

test("an empty Dicionário says so", async () => {
  const { list } = await sectionWith();
  expect(text(render(list, "pt-BR"))).toContain("Nenhum Termo ainda");
});

test("a Dicionário that cannot be read has no form, and is not replaced", async () => {
  const storage = new FakeStorage({ dictionary: { version: 99, data: {} } });
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const system = new FakeSystem("pt-BR");
  const http = new FakeHttp([], clock);
  const list = createTermList(createCore({ http, storage, clock, system }));
  await settled();
  const html = render(list);
  expect(html).not.toContain("<form");
  expect(text(html)).toContain("could not be read");
  expect(storage.written).toEqual({});
});

const refusals: {
  [Type in TermRefusal["type"]]: TermRefusal & { type: Type };
} = {
  "no-spelling": { type: "no-spelling" },
  "repeated-spelling": { type: "repeated-spelling", spelling: "Kaelith" },
  "spelling-is-heard-form": {
    type: "spelling-is-heard-form",
    spelling: "Kaelith",
  },
  "common-word": { type: "common-word", heardForm: "casa" },
  "heard-form-taken": {
    type: "heard-form-taken",
    heardForm: "caelite",
    spelling: "Kaelith",
  },
  "not-found": { type: "not-found" },
};

test.each(["pt-BR", "en"] as const)(
  "each refusal has its own message in %s, with the words it is about",
  (language) => {
    const { refusal: messageOf } = dictionaryStrings[language];
    const messages = Object.values(refusals).map((refusal) => {
      const message = messageOf(refusal);
      if ("spelling" in refusal) expect(message).toContain(refusal.spelling);
      if ("heardForm" in refusal) expect(message).toContain(refusal.heardForm);
      return message;
    });
    expect(new Set(messages).size).toBe(Object.keys(refusals).length);
  },
);

test("the region of the messages is there before any of them", async () => {
  const region = '<div role="status">';
  const { core } = await sectionWith(openMic);
  const list = createTermList(core);
  expect(render(list)).toBe(`${region}</div>`);
  await settled();
  expect(render(list)).toContain(`${region}</div>`);

  const unreadable = createTermList({
    ...core,
    dictionary: () => Promise.reject(new Error("unreadable")),
  });
  await settled();
  const html = render(unreadable);
  expect(html.startsWith(`${region}<p class="warning">`)).toBe(true);
  expect(text(html)).toContain("could not be read");
});
