import { expect, test } from "vitest";
import { Groq } from "../src/groq.ts";

test.each(["", "  "])("refuses to start with the empty key %j", (apiKey) => {
  expect(
    () =>
      new Groq({
        apiKey,
        fetch: () => Promise.reject(new Error("must not be called")),
        sleep: () => Promise.resolve(),
        log: () => undefined,
      }),
  ).toThrow("key is empty");
});
