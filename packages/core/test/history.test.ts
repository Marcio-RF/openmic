import { expect, test, vi } from "vitest";
import { createCore, DictationCancelled, type JsonValue } from "../src/index";
import { EMBEDDED_FINGERPRINT } from "../src/models";
import { FakeClock, FakeStorage, FakeSystem } from "./fakes";

const NOW = "2026-01-02T03:04:05.000Z";
const recording = { audioRef: "recording-7", durationMs: 4200 };
const older = {
  id: 7,
  at: Date.parse(NOW) - 1_000,
  text: "Antes.",
  rawText: "antes",
  language: "pt",
  cleaned: true,
};

/** A core whose Ditados all have the text "oi", without the Limpeza. */
function app() {
  const clock = new FakeClock(NOW);
  const storage = new FakeStorage({
    history: { version: 1, data: { items: [older] } },
    "models-file": {
      version: 1,
      data: {
        file: null,
        readAt: Date.parse(NOW),
        embedded: EMBEDDED_FINGERPRINT,
      },
    },
  });
  const core = createCore({
    http: {
      send: ({ url }) =>
        Promise.resolve(
          url.endsWith("/transcriptions")
            ? {
                type: "response",
                status: 200,
                headers: {},
                body: '{"text":"oi"}',
              }
            : { type: "timeout" },
        ),
    },
    storage,
    clock,
    system: new FakeSystem("pt-BR"),
  });
  const texts = async () => (await core.history()).map(({ text }) => text);
  return { core, storage, texts };
}

/** Holds the writes of a document until `release`. */
function hold(storage: FakeStorage, held: string) {
  const write = storage.write.bind(storage);
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const asked = vi.fn();
  storage.write = async (name: string, document: JsonValue) => {
    if (name === held) {
      asked();
      await released;
    }
    await write(name, document);
  };
  return { asked, release };
}

/** Makes the writes of a document fail. */
function fail(storage: FakeStorage, failing: string) {
  const write = storage.write.bind(storage);
  storage.write = (name, document) =>
    name === failing
      ? Promise.reject(new Error("disk full"))
      : write(name, document);
}

test("two Ditados that end in the same millisecond are two items", async () => {
  const { core, texts } = app();
  const results = await Promise.all([
    core.processDictation(recording),
    core.processDictation(recording),
  ]);
  const [one, other] = results.map((result) =>
    result.type === "text" ? result.historyId : undefined,
  );
  expect(one).toBeDefined();
  expect(other).not.toBe(one);
  expect(await texts()).toEqual(["oi", "oi", "Antes."]);
  await core.deleteHistoryItem(one ?? 0);
  expect((await core.history()).map(({ id }) => id)).toEqual([other, older.id]);
});

test("a Ditado does not wait for its item to be stored", async () => {
  const { core, storage, texts } = app();
  const { release } = hold(storage, "history");
  expect(await core.processDictation(recording)).toMatchObject({ text: "oi" });
  expect(storage.written).not.toHaveProperty("history");
  release();
  expect(await texts()).toEqual(["oi", "Antes."]);
});

test("a Ditado whose item cannot be stored still gives its text", async () => {
  const { core, storage, texts } = app();
  fail(storage, "history");
  expect(await core.processDictation(recording)).toMatchObject({ text: "oi" });
  expect(await texts()).toEqual(["Antes."]);
});

test("nothing is left of a Ditado that ended just before the Histórico was turned off", async () => {
  const { core, storage, texts } = app();
  const { asked, release } = hold(storage, "history");
  await core.processDictation(recording);
  await vi.waitFor(() => {
    expect(asked).toHaveBeenCalled();
  });
  const off = core.changeSettings({ history: false });
  release();
  expect(await off).toMatchObject({ history: false });
  expect(await texts()).toEqual([]);
});

test("nothing appears of a Ditado that ends while the Histórico is turned off", async () => {
  const { core, storage, texts } = app();
  const { asked, release } = hold(storage, "settings");
  const off = core.changeSettings({ history: false });
  await vi.waitFor(() => {
    expect(asked).toHaveBeenCalled();
  });
  // The settings still say that it is on.
  expect(await core.processDictation(recording)).toMatchObject({ text: "oi" });
  release();
  await off;
  expect(await texts()).toEqual([]);
});

test("a Histórico that could not be deleted is not off", async () => {
  const { core, storage, texts } = app();
  fail(storage, "history");
  await expect(core.changeSettings({ history: false })).rejects.toThrow(
    "disk full",
  );
  expect(await core.settings()).toMatchObject({ history: true });
  expect(await texts()).toEqual(["Antes."]);
});

test("a Histórico that could not be turned off is still on, and works", async () => {
  const { core, storage, texts } = app();
  fail(storage, "settings");
  await expect(core.changeSettings({ history: false })).rejects.toThrow(
    "disk full",
  );
  expect(await core.settings()).toMatchObject({ history: true });
  await core.processDictation(recording);
  expect(await texts()).toEqual(["oi"]);
});

test("a deletion that fails says so", async () => {
  const { core, storage, texts } = app();
  fail(storage, "history");
  await expect(core.deleteHistoryItem(older.id)).rejects.toThrow("disk full");
  await expect(core.clearHistory()).rejects.toThrow("disk full");
  expect(await texts()).toEqual(["Antes."]);
});

test("the items that are not too old are given even if the others cannot be deleted", async () => {
  const { core, storage } = app();
  const eightDaysAgo = Date.parse(NOW) - 8 * 24 * 60 * 60_000;
  await storage.write("history", {
    version: 1,
    data: { items: [{ ...older, id: 6, at: eightDaysAgo }, older] },
  });
  fail(storage, "history");
  expect(await core.history()).toEqual([older]);
});

test("a Ditado cancelled while the core looks at the Histórico leaves no item", async () => {
  const { core, storage, texts } = app();
  const cancellation = { cancelled: false };
  let reads = 0;
  const read = storage.read.bind(storage);
  storage.read = (name) => {
    // The first one is for the expired items. The last one is just before the
    // result.
    if (name === "history" && ++reads === 2) cancellation.cancelled = true;
    return read(name);
  };
  await expect(
    core.processDictation(recording, cancellation),
  ).rejects.toBeInstanceOf(DictationCancelled);
  expect(await texts()).toEqual(["Antes."]);
});
