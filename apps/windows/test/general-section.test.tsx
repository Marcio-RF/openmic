import type { SettingsChange } from "@openmic/core";
import { describe, expect, test } from "vitest";
import type { Language } from "../src/language.tsx";
import { GeneralSection } from "../src/settings/general/GeneralSection.tsx";
import {
  createOptions,
  type Options,
} from "../src/settings/general/options.ts";
import { coreOver, FakeStorage, renderIn, settled } from "./sections.tsx";
import { settingsExamples, windowsChanges } from "./wire.ts";

/** The real core, with what the app was told to follow. */
async function app({
  documents = {},
  startsWithWindows = (wanted: boolean | null) => wanted ?? true,
  wait = () => Promise.resolve(),
}: {
  documents?: ConstructorParameters<typeof FakeStorage>[0];
  startsWithWindows?: (wanted: boolean | null) => boolean;
  /** How long Windows takes with the options. */
  wait?: () => Promise<void>;
} = {}) {
  const storage = new FakeStorage(documents);
  const core = coreOver(storage);
  const applied: unknown[] = [];
  let send: (change: SettingsChange) => void = () => undefined;
  const options = createOptions({
    core,
    applySettings: async (settings) => {
      applied.push(settings);
      await wait();
      return startsWithWindows(settings.windows.startWithWindows);
    },
    onSettingsChange: (onChange) => {
      send = onChange;
      return Promise.resolve(() => undefined);
    },
  });
  await options.start();
  return {
    applied,
    options,
    storage,
    /** From the tray or the FAB. */
    send: async (change: SettingsChange) => {
      send(change);
      await settled();
    },
  };
}

function render(options: Options, language: Language = "en"): string {
  return renderIn(language, <GeneralSection options={options} />);
}

/** Each switch, by its label, and whether it is on. */
function switches(html: string): Partial<Record<string, boolean>> {
  const found = [
    ...html.matchAll(/<label[^>]*><span>([^<]*).*?<input([^>]*)>/g),
  ].map(([, label = "", input = ""]): [string, boolean] => [
    label,
    input.includes("checked"),
  ]);
  return Object.fromEntries(found);
}

describe("the options", () => {
  test("the app follows them as soon as it opens", async () => {
    const { applied, options } = await app();
    expect(applied).toEqual([settingsExamples.initial]);
    expect(switches(render(options))).toEqual({
      "Show the FAB": false,
      "Start with Windows": true,
      "Start and end sounds": true,
    });
  });

  test("a change is stored, followed and shown", async () => {
    const { applied, options, storage } = await app();
    await options.change({ sounds: false });
    await options.change({ languages: settingsExamples.changed.languages });
    await options.change({ windows: { startWithWindows: false } });
    await options.change({ windows: windowsChanges.showFab });
    await options.change({ windows: windowsChanges.fabPosition });
    expect(applied.at(-1)).toEqual(settingsExamples.changed);
    expect(storage.written.settings).toEqual({
      version: 5,
      data: settingsExamples.changed,
    });
    expect(switches(render(options))).toEqual({
      "Show the FAB": true,
      "Start with Windows": false,
      "Start and end sounds": false,
    });
  });

  test("the app follows quick changes in their order, whatever each one takes", async () => {
    let calls = 0;
    const waits = [20, 0];
    const { applied, options } = await app({
      wait: () => new Promise((done) => setTimeout(done, waits[calls++ - 1])),
    });
    await Promise.all([
      options.change({ sounds: false }),
      options.change({ windows: { showFab: true } }),
    ]);
    expect(applied).toHaveLength(3);
    expect(switches(render(options))).toMatchObject({
      "Show the FAB": true,
      "Start and end sounds": false,
    });
  });

  test("a change in the tray shows up in the settings at once", async () => {
    const { applied, options, send } = await app();
    let changes = 0;
    options.subscribe(() => changes++);
    await send({ windows: windowsChanges.showFab });
    expect(changes).toBe(1);
    expect(applied).toHaveLength(2);
    expect(switches(render(options))["Show the FAB"]).toBe(true);
  });

  test("a change that is not stored is not followed, and the user knows", async () => {
    const { applied, options, storage } = await app();
    const write = storage.write.bind(storage);
    storage.write = () => Promise.reject(new Error("disk full"));
    await options.change({ sounds: false });
    expect(applied).toHaveLength(1);
    expect(switches(render(options))["Start and end sounds"]).toBe(true);
    expect(render(options)).toContain("could not be changed");

    storage.write = write;
    await options.change({ sounds: false });
    expect(render(options)).not.toContain("could not be changed");
  });

  test("the app does not follow the Histórico, and what failed in Geral stays", async () => {
    const { applied, options, storage } = await app();
    const write = storage.write.bind(storage);
    storage.write = () => Promise.reject(new Error("disk full"));
    await options.change({ sounds: false });
    storage.write = write;
    await options.turnHistory(false);
    expect(applied).toHaveLength(1);
    expect(render(options)).toContain("could not be changed");
  });

  test("the Histórico does not wait for the other changes", async () => {
    let calls = 0;
    const { options } = await app({
      // Windows only answers when the app opens.
      wait: () =>
        calls++ === 0 ? Promise.resolve() : new Promise(() => undefined),
    });
    void options.change({ sounds: false });
    let isTurned = false;
    void options.turnHistory(false).then(() => (isTurned = true));
    await settled();
    expect(isTurned).toBe(true);
  });

  test("options that cannot be read are not replaced", async () => {
    const documents = { settings: { version: 99, data: {} } };
    const { applied, options, send, storage } = await app({ documents });
    await send({ windows: windowsChanges.showFab });
    expect(applied).toEqual([]);
    expect(storage.written).toEqual({});
    expect(switches(render(options))).toEqual({});
    expect(render(options)).toContain("could not be read");
  });

  test("the start with Windows is shown as Windows has it", async () => {
    const { options } = await app({ startsWithWindows: () => false });
    // As in the development variant, where nobody chose.
    expect(switches(render(options))["Start with Windows"]).toBe(false);
    expect(render(options)).not.toContain("did not accept");
    await options.change({ windows: { startWithWindows: true } });
    expect(switches(render(options))["Start with Windows"]).toBe(false);
    expect(render(options)).toContain("did not accept");
  });
});

test("the section has the shortcut and the options of the spec", async () => {
  const { options } = await app();
  const html = render(options, "pt-BR");
  expect(html).toContain("Atalho do Ditado");
  expect(html).toContain("<kbd>Ctrl</kbd> + <kbd>Win</kbd>");
  expect(Object.keys(switches(html))).toEqual([
    "Mostrar o FAB",
    "Iniciar com o Windows",
    "Sons de início e fim",
  ]);
});
