import { WHISPER_LANGUAGES } from "@openmic/core";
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
import { GeneralSection } from "../src/settings/general/GeneralSection.tsx";
import {
  createOptions,
  type Options,
} from "../src/settings/general/options.ts";
import { LanguagesSection } from "../src/settings/languages/LanguagesSection.tsx";
import {
  languageActions,
  languageName,
  languagesToAdd,
  moveUp,
  remove,
} from "../src/settings/languages/list.ts";

/** The options of an app that just opened, on a system in Portuguese. */
async function openedApp(storage = new FakeStorage({})): Promise<Options> {
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const options = createOptions({
    core: createCore({
      http: new FakeHttp([], clock),
      storage,
      clock,
      system: new FakeSystem("pt-BR"),
    }),
    applySettings: () => Promise.resolve(true),
    onSettingsChange: () => Promise.resolve(() => undefined),
  });
  await options.start();
  return options;
}

function render(
  options: Options,
  language: Language = "en",
  Section = LanguagesSection,
): string {
  return renderToStaticMarkup(
    <LanguageContext value={language}>
      <Section options={options} />
    </LanguageContext>,
  );
}

/** The text of each language of the list, and the buttons that work. */
function list(html: string) {
  return [...html.matchAll(/<li>(.*?)<\/li>/g)].map(([, item = ""]) => ({
    text: item
      .replace(/<button.*?<\/button>/g, "")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
    buttons: [...item.matchAll(/<button([^>]*)>/g)].flatMap(
      ([, button = ""]) =>
        button.includes("disabled")
          ? []
          : [/aria-label="([^"]*)"/.exec(button)?.[1]],
    ),
  }));
}

describe("the list", () => {
  test("has the language of the system at first, which cannot be removed", async () => {
    expect(list(render(await openedApp()))).toEqual([
      { text: "Portuguese main", buttons: [] },
    ]);
  });

  test("is in the order of the user, with the main one and the ones not verified marked", async () => {
    const options = await openedApp();
    await options.change({ languages: ["de", "en", "pt"] });
    expect(list(render(options, "pt-BR"))).toEqual([
      {
        text: "Alemão principal não verificado",
        buttons: ["Remover: Alemão"],
      },
      { text: "Inglês", buttons: ["Subir: Inglês", "Remover: Inglês"] },
      {
        text: "Português",
        buttons: ["Subir: Português", "Remover: Português"],
      },
    ]);
  });

  test("offers all the other languages of Whisper", async () => {
    const options = await openedApp();
    const offered = [
      ...render(options).matchAll(/<option value="(\w+)">([^<]*)/g),
    ].map(([, language, name]) => [language, name]);
    expect(offered).toHaveLength(WHISPER_LANGUAGES.length - 1);
    expect(offered).toContainEqual(["en", "English"]);
    expect(offered).toContainEqual(["yue", "Cantonese (not verified)"]);
  });

  test("says when it could not be changed, and only there", async () => {
    const storage = new FakeStorage({});
    const options = await openedApp(storage);
    storage.write = () => Promise.reject(new Error("disk full"));
    await options.change({ languages: ["en"] });
    expect(render(options)).toContain("languages could not be changed");
    expect(render(options, "en", GeneralSection)).not.toContain(
      "could not be changed",
    );
    await options.change({ sounds: false });
    expect(render(options)).not.toContain("could not be changed");
    expect(list(render(options))).toHaveLength(1);
  });

  test("is not shown when the settings cannot be read", async () => {
    const settings = { version: 99, data: {} };
    const html = render(await openedApp(new FakeStorage({ settings })));
    expect(html).toContain("could not be read");
    expect(html).not.toContain("<button");
  });
});

describe("clicks that come before the last change is stored", () => {
  /** Three languages, and what is stored after the clicks. */
  async function after(
    click: (actions: ReturnType<typeof languageActions>) => Promise<unknown>[],
    languages = ["pt", "en", "de"],
  ) {
    const options = await openedApp();
    await options.change({ languages });
    await Promise.all(click(languageActions(options)));
    const state = options.state();
    if (state.type !== "ready") throw new Error(state.type);
    expect(state.failed).toBeNull();
    return state.settings.languages;
  }

  test("none undoes another", async () => {
    expect(
      await after(({ add, remove }) => [remove("pt"), remove("de"), add("fr")]),
    ).toEqual(["en", "fr"]);
    expect(await after(({ moveUp }) => [moveUp("de"), moveUp("de")])).toEqual([
      "de",
      "pt",
      "en",
    ]);
  });

  test("the same language is only added once", async () => {
    expect(await after(({ add }) => [add("fr"), add("fr")], ["pt"])).toEqual([
      "pt",
      "fr",
    ]);
  });

  test("the last language stays", async () => {
    expect(
      await after(({ remove }) => [remove("pt"), remove("en")], ["pt", "en"]),
    ).toEqual(["en"]);
  });
});

test("a language goes up one place, and the first stays", () => {
  expect(moveUp(["pt", "en", "de"], "de")).toEqual(["pt", "de", "en"]);
  expect(moveUp(["pt", "en", "de"], "en")).toEqual(["en", "pt", "de"]);
  expect(moveUp(["pt", "en", "de"], "pt")).toEqual(["pt", "en", "de"]);
});

test("only the language that is removed goes", () => {
  expect(remove(["pt", "en", "de"], "en")).toEqual(["pt", "de"]);
});

test("the languages to add are in the order of their names", () => {
  const names = languagesToAdd(["pt"], "pt-BR").map(({ name }) => name);
  expect(names.slice(0, 3)).toEqual(["Africâner", "Albanês", "Alemão"]);
  // An accent does not send a name to the end.
  expect(names.indexOf("Árabe")).toBeLessThan(names.indexOf("Basco"));
});

test.each(["pt-BR", "en"] as const)(
  "each language of Whisper has a name of its own in %s",
  (shownIn) => {
    const names = WHISPER_LANGUAGES.map((each) => languageName(each, shownIn));
    expect(new Set(names).size).toBe(WHISPER_LANGUAGES.length);
    expect(names.filter((name) => /^[A-Z]?[a-z]{1,2}$/.test(name))).toEqual(
      shownIn === "en" ? ["Lao"] : [],
    );
  },
);

test.each([
  ["jw", "Javanês", "Javanese"],
  ["haw", "Havaiano", "Hawaiian"],
  ["ba", "Bashkir", "Bashkir"],
  ["bo", "Tibetano", "Tibetan"],
])("the name of %s is known", (language, portuguese, english) => {
  expect(languageName(language, "pt-BR")).toBe(portuguese);
  expect(languageName(language, "en")).toBe(english);
});
