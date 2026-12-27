import { expect, test } from "vitest";
import {
  readDocument,
  UnsupportedDocumentVersionError,
  writeDocument,
  type DocumentDefinition,
} from "../src/documents";
import { FakeStorage } from "./fakes";

const list: DocumentDefinition<{ items: string[] }> = {
  name: "list",
  initial: { items: [] },
  isValid: (data) => Array.isArray((data as { items?: unknown }).items),
  // Version 1 was the bare array.
  migrations: [(data) => ({ items: data as string[] })],
};

test("changing what was read does not change the initial value of the next read", async () => {
  const storage = new FakeStorage({});

  (await readDocument(storage, list)).items.push("mine");

  expect(await readDocument(storage, list)).toEqual({ items: [] });
});

test("a document is written in the current version", async () => {
  const storage = new FakeStorage({});

  await writeDocument(storage, list, { items: ["mine"] });

  expect(storage.written).toEqual({
    list: { version: 2, data: { items: ["mine"] } },
  });
});

test("a document from an older version is migrated when it is read", async () => {
  const storage = new FakeStorage({ list: { version: 1, data: ["mine"] } });

  expect(await readDocument(storage, list)).toEqual({ items: ["mine"] });
});

test.each([
  ["from a newer version", { version: 3, data: { items: [] } }],
  ["without data", { version: 1 }],
  ["with malformed data", { version: 2, data: {} }],
])("a document %s is refused", async (_, stored) => {
  const storage = new FakeStorage({ list: stored });

  await expect(readDocument(storage, list)).rejects.toThrow(
    UnsupportedDocumentVersionError,
  );
});
