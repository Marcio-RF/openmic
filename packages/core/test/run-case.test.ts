import { expect, test } from "vitest";
import type { Core, Ports } from "../src/index";
import type { CoreCase } from "./expand-cases.ts";
import { runCase, type CoreModule } from "./run-case";

const withoutPorts: CoreCase = {
  description: "",
  call: { operation: "settings", input: null },
  expect: { result: { value: null }, requests: [], documents: {} },
};
const request = { method: "GET", url: "https://a.test", timeoutMs: 1 } as const;

/** A core whose only operation uses the ports, and gives nothing back. */
const coreThat = (use: (ports: Ports) => unknown): CoreModule => ({
  createCore: (ports) =>
    ({
      settings: async () => {
        await use(ports);
      },
    }) as unknown as Core,
  checkPorts: () => Promise.reject(new Error("Not in these tests")),
});

const uses: [string, (ports: Ports) => unknown][] = [
  ["http", ({ http }) => http.send(request)],
  ["documents", ({ storage }) => storage.read("settings")],
  ["documents", ({ storage }) => storage.write("settings", {})],
  ["clock", ({ clock }) => clock.now()],
  ["systemLanguage", ({ system }) => system.language()],
];

test("a case without ports passes when the core uses none", async () => {
  const core = coreThat(() => undefined);
  expect(await runCase(core, withoutPorts)).toStrictEqual(withoutPorts.expect);
});

test.each(uses)(
  "the use of a port without `%s` in the case fails it",
  async (field, use) => {
    await expect(runCase(coreThat(use), withoutPorts)).rejects.toThrow(field);
  },
);

test.each(uses)(
  "the use of a port without `%s` fails the case even if the core hides the error",
  async (field, use) => {
    const core = coreThat(async (ports) => {
      try {
        await use(ports);
      } catch {
        // As the core does when it can go on without the port.
      }
    });
    await expect(runCase(core, withoutPorts)).rejects.toThrow(field);
  },
);

test.each(uses)(
  "the use of a port without `%s` is not an error that the case can expect",
  async (field, use) => {
    const expecting = {
      ...withoutPorts,
      expect: { ...withoutPorts.expect, result: { error: "Error" } },
    };
    await expect(runCase(coreThat(use), expecting)).rejects.toThrow(field);
  },
);

test("empty documents are a storage that the core can use", async () => {
  const core = coreThat(async ({ storage }) => {
    await storage.write("list", [await storage.read("list")]);
  });
  const observed = await runCase(core, { ...withoutPorts, documents: {} });
  expect(observed.documents).toEqual({ list: [null] });
});
