import { dispensableDocument, type DocumentDefinition } from "./documents";
import { isJsonObject, type JsonValue } from "./json";
import {
  EMBEDDED_FINGERPRINT,
  EMBEDDED_MODELS,
  parseModels,
  type ModelsFile,
} from "./models";
import type { HttpResult, Ports } from "./ports";
import { DAY_MS, hasPassed, isTimeOrNull } from "./time";

/** Fixed in the app. The apps that are installed depend on it (ADR 0004). */
const MODELS_URL =
  "https://raw.githubusercontent.com/Marcio-RF/openmic/main/models.v1.json";

// A type and not an interface, which would not be a `JsonValue`.
type StoredModels = {
  /** The last valid file of the repository. Null while there was none. */
  file: JsonValue;
  /** When the app last tried to read the file, whatever came of it. */
  readAt: number | null;
  /**
   * The `EMBEDDED_FINGERPRINT` of the app that stored this. An app that comes
   * with another copy starts over: its copy may be newer than the file.
   */
  embedded: string;
};

const MODELS_FILE: DocumentDefinition<StoredModels> = {
  name: "models-file",
  initial: { file: null, readAt: null, embedded: EMBEDDED_FINGERPRINT },
  // `parseModels` validates the file.
  isValid: (data) =>
    isJsonObject(data) &&
    data.file !== undefined &&
    isTimeOrNull(data.readAt) &&
    typeof data.embedded === "string",
  migrations: [],
};

/** The models file that is in use, and how it gets newer. */
export interface CurrentModels {
  get(): Promise<ModelsFile>;
  /**
   * Reads the file of the repository, unless the last try was more recent than
   * the interval. A failure changes nothing, and this never rejects.
   */
  refresh(minIntervalMs?: number): Promise<void>;
}

/** Always the same file, without any request. */
export function fixedModels(models: ModelsFile): CurrentModels {
  return {
    get: () => Promise.resolve(models),
    refresh: () => Promise.resolve(),
  };
}

/** The last valid file of the repository, or the one that comes with the app. */
export function repositoryModels({
  http,
  storage,
  clock,
}: Pick<Ports, "http" | "storage" | "clock">): CurrentModels {
  const document = dispensableDocument(storage, MODELS_FILE);
  // Kept in memory too, so that a storage that fails does not make the app read
  // the file again and again, and two reads never start together.
  let loading: Promise<StoredModels> | undefined;
  const load = () =>
    (loading ??= document
      .read()
      .then((stored) =>
        stored.embedded === EMBEDDED_FINGERPRINT
          ? stored
          : { ...MODELS_FILE.initial },
      ));

  return {
    async get() {
      // An older app may have stored it, so it is validated again.
      return validModels((await load()).file) ?? EMBEDDED_MODELS;
    },
    async refresh(minIntervalMs = DAY_MS) {
      const stored = await load();
      if (!hasPassed(minIntervalMs, stored.readAt, clock)) return;
      stored.readAt = clock.now();
      const result = await http
        .send({ method: "GET", url: MODELS_URL, timeoutMs: 10_000 })
        .catch(() => null);
      const models = result && modelsIn(result);
      if (models) stored.file = models as unknown as JsonValue;
      await document.write(stored);
    },
  };
}

function modelsIn(result: HttpResult): ModelsFile | null {
  if (result.type !== "response" || result.status !== 200) return null;
  try {
    return validModels(JSON.parse(result.body));
  } catch {
    return null;
  }
}

function validModels(file: unknown): ModelsFile | null {
  try {
    return parseModels(file);
  } catch {
    return null;
  }
}
