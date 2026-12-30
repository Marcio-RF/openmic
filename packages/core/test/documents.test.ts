import { expect, test, vi } from "vitest";
import {
  dispensableDocument,
  readDocument,
  requiredDocument,
  UnsupportedDocumentVersionError,
  writeDocument,
  type DocumentDefinition,
} from "../src/documents";
import { FakeStorage } from "./fakes";

/** A change that adds an item, and gives how many there are. */
const add =
  (item: string) =>
  ({ items }: { items: string[] }) => ({
    data: { items: [...items, item] },
    result: items.length + 1,
  });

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

test("two changes at the same time are both kept, in the order they were asked for", async () => {
  const document = requiredDocument(new FakeStorage({}), list);

  const counts = await Promise.all([
    document.change(add("first")),
    document.change(add("second")),
  ]);

  expect(counts).toEqual([1, 2]);
  expect(await document.read()).toEqual({ items: ["first", "second"] });
});

test("a change that could not be stored says so, and the next one still works", async () => {
  const storage = new FakeStorage({});
  vi.spyOn(storage, "write").mockRejectedValueOnce(new Error("disk full"));
  const document = requiredDocument(storage, list);

  const [failed, next] = await Promise.allSettled([
    document.change(add("lost")),
    document.change(add("kept")),
  ]);

  expect(failed).toEqual({
    status: "rejected",
    reason: new Error("disk full"),
  });
  expect(next).toEqual({ status: "fulfilled", value: 1 });
  expect(await document.read()).toEqual({ items: ["kept"] });
});

test("a required document that cannot be read is not written over", async () => {
  const storage = new FakeStorage({ list: { version: 3, data: "newer" } });
  const document = requiredDocument(storage, list);

  await expect(document.read()).rejects.toThrow(
    UnsupportedDocumentVersionError,
  );
  await expect(document.change(add("mine"))).rejects.toThrow(
    UnsupportedDocumentVersionError,
  );
  expect(storage.written).toEqual({});
});

test("a dispensable document that cannot be read starts over", async () => {
  const storage = new FakeStorage({ list: { version: 3, data: "newer" } });
  const document = dispensableDocument(storage, list);

  await expect(document.read()).resolves.toEqual({ items: [] });
  await expect(document.change(add("mine"))).resolves.toBe(1);
  expect(storage.written).toEqual({
    list: { version: 2, data: { items: ["mine"] } },
  });
});

test("a dispensable document never rejects when the storage fails", async () => {
  const broken = () => Promise.reject(new Error("disk"));
  const document = dispensableDocument({ read: broken, write: broken }, list);

  await expect(document.read()).resolves.toEqual({ items: [] });
  await expect(document.change(add("lost"))).resolves.toBe(1);
  await expect(document.write({ items: ["lost"] })).resolves.toBeUndefined();
});

test("a change without data writes nothing", async () => {
  const storage = new FakeStorage({});
  const document = requiredDocument(storage, list);

  expect(await document.change(({ items }) => ({ result: items.length }))).toBe(
    0,
  );
  expect(storage.written).toEqual({});
});
