import type { JsonValue } from "@openmic/core";
import { describe, expect, test } from "vitest";
import type { Language } from "../src/language.tsx";
import { GeneralSection } from "../src/settings/general/GeneralSection.tsx";
import { createOptions } from "../src/settings/general/options.ts";
import {
  createHistory,
  type History,
} from "../src/settings/history/history.ts";
import { HistorySection } from "../src/settings/history/HistorySection.tsx";
import { coreOver, FakeStorage, renderIn } from "./sections.tsx";

const NOW = Date.parse("2026-01-02T12:00:00.000Z");
const older = {
  id: 1,
  at: NOW - 60_000,
  text: "Vamos na quarta.",
  rawText: "vamos na terça não na quarta",
  language: "pt",
  cleaned: true,
};
const newer = {
  id: 2,
  at: NOW,
  text: "see you there",
  rawText: "see you there",
  language: "en",
  cleaned: false,
};
const stored = { version: 1, data: { items: [older, newer] } };
const unreadable = { version: 99, data: {} };

/** The Histórico over the real core, after the app opened. */
async function app(documents: Record<string, JsonValue> = { history: stored }) {
  const storage = new FakeStorage(documents);
  const core = coreOver(storage, new Date(NOW).toISOString());
  const options = createOptions({
    core,
    applySettings: () => Promise.resolve(true),
    onSettingsChange: () => Promise.resolve(() => undefined),
  });
  await options.start();
  const copied: string[] = [];
  const clipboard = { isBusy: false };
  const history = createHistory({
    core,
    options,
    copyText: (text) => {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- As `desktop.rs` rejects.
      if (clipboard.isBusy) return Promise.reject(null);
      copied.push(text);
      return Promise.resolve();
    },
  });
  await history.reload();
  return { clipboard, copied, core, history, options, storage };
}

function render(history: History, language: Language = "en"): string {
  return renderIn(language, <HistorySection history={history} />);
}

const textsOf = ({ state }: History) => {
  const { items } = state();
  return typeof items === "string" ? items : items.map(({ text }) => text);
};
const diskFull = () => Promise.reject(new Error("disk full"));

describe("the list", () => {
  test("has the final text, the raw one, the language and whether there was a Limpeza", async () => {
    const { history } = await app();
    const [first = "", second = ""] = render(history).split("<li>").slice(1);
    expect(first).toContain("see you there");
    expect(first).toMatch(/Jan 2, 2026.* · English · Without cleanup</);
    expect(second).toContain("Vamos na quarta.");
    expect(second).toMatch(/ · Portuguese</);
    // Closed until the user opens it.
    expect(second).toMatch(
      /<details><summary>Raw text<\/summary>.*vamos na terça não na quarta.*<\/details>/,
    );
  });

  test("says nothing about what is there before it is read", () => {
    const pending = () => new Promise<never>(() => undefined);
    const history = createHistory({
      core: {
        history: pending,
        deleteHistoryItem: pending,
        clearHistory: pending,
      },
      options: { isHistoryOn: pending, turnHistory: pending },
      copyText: pending,
    });
    void history.reload();
    expect(render(history)).toBe('<div role="status"></div>');
  });

  test("shows a Ditado that came after it was read, and tells who is looking", async () => {
    const { history, storage } = await app({});
    expect(render(history)).toContain("No dictations in the last 7 days");
    let changes = 0;
    history.subscribe(() => changes++);
    await storage.write("history", stored);
    await history.reload();
    expect(changes).toBe(1);
    expect(textsOf(history)).toEqual(["see you there", "Vamos na quarta."]);
  });

  test("an older read that takes longer does not replace a newer one", async () => {
    const { core, options, storage } = await app();
    let answerFirst: () => void = () => undefined;
    let reads = 0;
    const history = createHistory({
      core: {
        ...core,
        history: () =>
          ++reads === 1
            ? new Promise((resolve) => {
                answerFirst = () => {
                  resolve([older]);
                };
              })
            : core.history(),
      },
      options,
      copyText: () => Promise.resolve(),
    });
    const first = history.reload();
    await storage.write("history", {
      version: 1,
      data: { items: [] },
    });
    await history.reload();
    answerFirst();
    await first;
    expect(textsOf(history)).toEqual([]);
  });

  test("one that cannot be read says so, and can still be deleted", async () => {
    const { history } = await app({ history: unreadable });
    expect(render(history)).toContain("could not be read");
    expect(render(history)).not.toContain("No dictations");
    history.askToClear();
    await history.answer(true);
    expect(render(history)).toContain("No dictations in the last 7 days");
  });

  test("without the options there is no switch", async () => {
    const { history } = await app({ history: stored, settings: unreadable });
    expect(render(history)).not.toContain('role="switch"');
    expect(render(history)).toContain("keeps no new dictations");
    expect(textsOf(history)).toHaveLength(2);
  });
});

describe("the switch", () => {
  test("to turn it off warns first, and deletes only after a yes", async () => {
    const { core, history } = await app();
    await history.turn(false);
    expect(render(history)).toContain("deletes all the dictations in it now");
    expect(render(history)).toContain('checked=""');
    expect(textsOf(history)).toHaveLength(2);

    await history.answer(false);
    expect(render(history)).not.toContain("deletes all");
    expect(await core.settings()).toMatchObject({ history: true });
    expect(textsOf(history)).toHaveLength(2);

    await history.turn(false);
    await history.answer(true);
    expect(await core.settings()).toMatchObject({ history: false });
    expect(await core.history()).toEqual([]);
    expect(render(history)).not.toContain('checked=""');
    expect(render(history)).toContain("is off and keeps no dictations");
  });

  test("to turn it on asks nothing", async () => {
    const { core, history } = await app();
    await core.changeSettings({ history: false });
    await history.reload();
    await history.turn(true);
    expect(await core.settings()).toMatchObject({ history: true });
    expect(render(history)).toContain('checked=""');
  });

  test("what could not be deleted is not shown as deleted, nor the Histórico as off", async () => {
    const { history, storage } = await app();
    storage.write = diskFull;
    await history.turn(false);
    await history.answer(true);
    expect(textsOf(history)).toHaveLength(2);
    expect(render(history)).toContain('checked=""');
    expect(render(history)).toContain("could not be turned off");
  });

  test("one that could not be turned on or off says so there, and not in Geral", async () => {
    const { core, history, options, storage } = await app();
    const general = () => renderIn("en", <GeneralSection options={options} />);
    const write = storage.write.bind(storage);
    storage.write = diskFull;
    await history.turn(false);
    await history.answer(true);
    expect(render(history)).toContain("could not be turned off");
    expect(general()).toContain("Start and end sounds");
    expect(general()).not.toContain('class="warning"');

    storage.write = write;
    await core.changeSettings({ history: false });
    storage.write = diskFull;
    await history.turn(true);
    expect(render(history)).toContain("could not be turned on");
    expect(general()).not.toContain('class="warning"');
  });
});

describe("the actions", () => {
  test("only an item that is deleted goes, without a question", async () => {
    const { history } = await app();
    await history.deleteItem(newer.id);
    expect(textsOf(history)).toEqual(["Vamos na quarta."]);
    expect(history.state().question).toBeNull();
  });

  test("to delete all asks first", async () => {
    const { history } = await app();
    history.askToClear();
    expect(render(history)).toContain("Delete all the dictations in");
    await history.answer(false);
    expect(textsOf(history)).toHaveLength(2);
    history.askToClear();
    await history.answer(true);
    expect(textsOf(history)).toEqual([]);
    expect(history.state().isOn).toBe(true);
  });

  test("an answer without a question deletes nothing", async () => {
    const { history } = await app();
    await history.answer(true);
    expect(textsOf(history)).toHaveLength(2);
  });

  test("a deletion that fails says so, until the next action", async () => {
    const { history, storage } = await app();
    const write = storage.write.bind(storage);
    storage.write = diskFull;
    await history.deleteItem(older.id);
    expect(textsOf(history)).toHaveLength(2);
    expect(render(history)).toContain("could not be deleted. Try");
    history.askToClear();
    await history.answer(true);
    expect(textsOf(history)).toHaveLength(2);
    expect(render(history)).toContain("The history could not be deleted");

    storage.write = write;
    await history.deleteItem(older.id);
    expect(render(history)).not.toContain("could not be deleted");
  });

  test("each text can be copied, and the item says whether it was", async () => {
    const { clipboard, copied, history } = await app();
    await history.copy(older, "text");
    await history.copy(older, "rawText");
    expect(copied).toEqual([
      "Vamos na quarta.",
      "vamos na terça não na quarta",
    ]);
    const [, ofNewer, ofOlder] = render(history).split("<li>");
    expect(ofOlder).toContain("Text copied");
    expect(ofNewer).not.toContain("Text copied");

    clipboard.isBusy = true;
    await history.copy(older, "text");
    expect(render(history)).toContain("could not be copied");
    expect(render(history)).not.toContain("Text copied");
  });
});

test("the section is also in Portuguese", async () => {
  const { history } = await app();
  await history.turn(false);
  const html = render(history, "pt-BR");
  for (const text of [
    "Guardar os Ditados no Histórico",
    "Desligar e apagar",
    "Inglês · Sem Limpeza",
    "Texto cru",
    "Copiar texto cru",
    "Apagar tudo",
  ]) {
    expect(html).toContain(text);
  }
});
