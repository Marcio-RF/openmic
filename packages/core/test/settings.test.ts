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
    history: true,
    windows: {
      showFab: true,
      startWithWindows: null,
      fabPosition: { x: 1, y: 2 },
    },
  });
});
