import type { JsonValue } from "./json";
import type { StoragePort } from "./ports";

/** A document the core owns. It is stored as `{ version, data }`. */
export interface DocumentDefinition<T extends JsonValue> {
  name: string;
  /** What to use while nothing is stored. */
  initial: T;
  /** Whether data in the current version has the shape of `T`. */
  isValid: (data: JsonValue) => boolean;
  /**
   * Upgrades, oldest first: the first takes version 1 to version 2, and so on.
   * The current version is one more than the number of migrations, so changing
   * a document's shape means appending a migration here and nothing else.
   */
  migrations: readonly ((data: JsonValue) => JsonValue)[];
}

/** The stored document is malformed or was written by a newer app. */
export class UnsupportedDocumentVersionError extends Error {
  override readonly name = "UnsupportedDocumentVersionError";
}

/** The only way stored documents enter the core, always in the current version. */
export async function readDocument<T extends JsonValue>(
  storage: StoragePort,
  definition: DocumentDefinition<T>,
): Promise<T> {
  const { name, initial, migrations } = definition;
  const stored = await storage.read(name);
  if (stored === null) return copy(initial);

  const { version, data } = stored as { version?: unknown; data?: JsonValue };
  if (data === undefined) {
    throw new UnsupportedDocumentVersionError(`Document "${name}" has no data`);
  }
  if (
    typeof version !== "number" ||
    !Number.isInteger(version) ||
    version < 1 ||
    version > currentVersion(definition)
  ) {
    throw new UnsupportedDocumentVersionError(
      `Document "${name}" has an unsupported version`,
    );
  }
  const current = migrations
    .slice(version - 1)
    .reduce<JsonValue>((older, migrate) => migrate(older), data);
  if (!definition.isValid(current)) {
    throw new UnsupportedDocumentVersionError(
      `Document "${name}" has malformed data`,
    );
  }
  return current as T;
}

export async function writeDocument<T extends JsonValue>(
  storage: StoragePort,
  definition: DocumentDefinition<T>,
  data: T,
): Promise<void> {
  const version = currentVersion(definition);
  await storage.write(definition.name, { version, data });
}

/** What a change makes of the stored data. */
export interface Changed<T extends JsonValue, R> {
  /** What to store. Without it, nothing is written. */
  data?: T;
  /** For who asked for the change. */
  result: R;
}

/**
 * The access to a document. Create it once and share it, because the changes
 * only wait for those of the same access.
 */
export interface StoredDocument<T extends JsonValue> {
  /** Gives a copy, which the caller may change. */
  read(): Promise<T>;
  /**
   * Applies the change to what is stored by then. Changes run one at a time, in
   * the order they were asked for, so that none is lost. One that fails does not
   * stop the next.
   */
  change<R>(apply: (stored: T) => Changed<T, R>): Promise<R>;
}

/**
 * For a document that must not be lost: one that cannot be read is refused, and
 * never written over. A read or a change that fails rejects.
 */
export function requiredDocument<T extends JsonValue>(
  storage: StoragePort,
  definition: DocumentDefinition<T>,
): StoredDocument<T> {
  return storedDocument(
    () => readDocument(storage, definition),
    (data) => writeDocument(storage, definition, data),
  );
}

/**
 * For a document that the core can do without: it never rejects. One that cannot
 * be read counts as the initial one, and a write that fails is lost.
 */
export function dispensableDocument<T extends JsonValue>(
  storage: StoragePort,
  definition: DocumentDefinition<T>,
) {
  const read = () =>
    readDocument(storage, definition).catch(() => copy(definition.initial));
  const write = (data: T) =>
    writeDocument(storage, definition, data).catch(() => undefined);
  return {
    ...storedDocument(read, write),
    /** Only for who keeps all the data in memory. It does not wait for changes. */
    write,
  };
}

function storedDocument<T extends JsonValue>(
  read: () => Promise<T>,
  write: (data: T) => Promise<void>,
): StoredDocument<T> {
  const inTurn = oneAtATime();
  return {
    read,
    change: (apply) =>
      inTurn(async () => {
        const { data, result } = apply(await read());
        if (data !== undefined) await write(data);
        return result;
      }),
  };
}

/** Runs each task when the ones before it have ended. */
export function oneAtATime() {
  let last: Promise<unknown> = Promise.resolve();
  return <R>(task: () => Promise<R>): Promise<R> => {
    const running = last.then(task);
    last = running.catch(() => undefined);
    return running;
  };
}

/** So that the caller cannot change the definition. */
function copy<T extends JsonValue>(initial: T): T {
  return JSON.parse(JSON.stringify(initial)) as T;
}

function currentVersion(definition: {
  migrations: readonly unknown[];
}): number {
  return definition.migrations.length + 1;
}
