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

/**
 * For a document that the core can do without: it never rejects. One that cannot
 * be read counts as the initial one, and a write that fails is lost.
 */
export function dispensableDocument<T extends JsonValue>(
  storage: StoragePort,
  definition: DocumentDefinition<T>,
) {
  return {
    read: (): Promise<T> =>
      readDocument(storage, definition).catch(() => copy(definition.initial)),
    write: (data: T): Promise<void> =>
      writeDocument(storage, definition, data).catch(() => undefined),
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
