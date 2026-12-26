import { expect, test } from "vitest";
import { redact } from "../src/redact.ts";

test("removes the key wherever it appears", () => {
  expect(redact('"Bearer my-secret" is invalid: my-secret', "my-secret")).toBe(
    '"Bearer [redacted]" is invalid: [redacted]',
  );
});

test("removes anything shaped like a Groq key or organization, even if it is not ours", () => {
  expect(redact("key gsk_Ab12 of `org_01xyz`", "other")).toBe(
    "key [redacted] of `[redacted]`",
  );
});

test("without a key it leaves ordinary text as it is", () => {
  expect(redact("no such file", "")).toBe("no such file");
});
