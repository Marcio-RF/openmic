import { expect, test, vi } from "vitest";
import { core } from "../src/core.ts";
import { recordDiagnosis } from "../src/native.ts";

// A first start of the app, without a network.
vi.mock("../src/native.ts", () => ({
  readDocument: () => Promise.resolve(null),
  recordDiagnosis: vi.fn(() => Promise.resolve()),
  sendHttp: () => Promise.resolve({ type: "network-error" }),
  systemLanguage: () => Promise.resolve("pt-BR"),
  writeDocument: () => Promise.resolve(),
}));

test("what the core tells of the models gets to Rust", async () => {
  await core.refreshModels();
  await vi.waitFor(() => {
    expect(recordDiagnosis).toHaveBeenLastCalledWith({
      type: "models-file",
      modelsFile: {
        inUse: "embedded",
        lastRead: {
          at: expect.any(Number) as number,
          outcome: { type: "network-error" },
        },
      },
    });
  });
});
