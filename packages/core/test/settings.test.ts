import { expect, test } from "vitest";
import { createCore } from "../src/index";
import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "./fakes";

function coreWith(storage: FakeStorage) {
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  return createCore({
    http: new FakeHttp([], clock),
    storage,
    clock,
    system: new FakeSystem("pt-BR"),
  });
}

test("two changes at the same time are both kept", async () => {
  const core = coreWith(new FakeStorage({}));
  await Promise.all([
    core.changeSettings({ sounds: false }),
    core.changeSettings({ windows: { showFab: true } }),
    core.changeSettings({ windows: { fabPosition: { x: 1, y: 2 } } }),
  ]);
  expect(await core.settings()).toEqual({
    sounds: false,
    windows: {
      showFab: true,
      startWithWindows: null,
      fabPosition: { x: 1, y: 2 },
    },
  });
});

test("a change that could not be stored says so, and the next one still works", async () => {
  const storage = new FakeStorage({});
  const write = storage.write.bind(storage);
  storage.write = () => Promise.reject(new Error("disk full"));
  const core = coreWith(storage);
  await expect(core.changeSettings({ sounds: false })).rejects.toThrow(
    "disk full",
  );
  storage.write = write;
  await core.changeSettings({ windows: { showFab: true } });
  expect(await core.settings()).toMatchObject({
    sounds: true,
    windows: { showFab: true },
  });
});
