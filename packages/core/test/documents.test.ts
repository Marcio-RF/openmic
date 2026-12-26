import { expect, test } from "vitest";
import { readDocument, type DocumentDefinition } from "../src/documents";
import { FakeStorage } from "./fakes";

test("changing what was read does not change the initial value of the next read", async () => {
  const definition: DocumentDefinition<{ items: string[] }> = {
    name: "list",
    initial: { items: [] },
    migrations: [],
  };
  const storage = new FakeStorage({});

  (await readDocument(storage, definition)).items.push("mine");

  expect(await readDocument(storage, definition)).toEqual({ items: [] });
});
