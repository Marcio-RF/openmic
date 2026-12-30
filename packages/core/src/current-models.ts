import type { ModelsFileRead } from "./diagnosis";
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
import type { Teller } from "./trace";

type HttpResponse = Extract<HttpResult, { type: "response" }>;

/** Fixed in the app. The apps that are installed depend on it (ADR 0004). */
const MODELS_URL =
  "https://raw.githubusercontent.com/Marcio-RF/openmic/main/models.v1.json";

// A type and not an interface, which would not be a `JsonValue`.
type StoredModels = {
  /** The last valid file of the repository. Null while there was none. */
  file: JsonValue;
  /** When the server last answered, whatever the answer was. */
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
   * Reads the file of the repository, unless the last answer was more recent
   * than the interval. Without an answer nothing changes, and the next call tries
   * again. Two reads never run at the same time, and this never rejects.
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
export function repositoryModels(
  { http, storage, clock }: Pick<Ports, "http" | "storage" | "clock">,
  teller: Teller,
): CurrentModels {
  const document = dispensableDocument(storage, MODELS_FILE);
  // Kept in memory too, so that a storage that fails does not make the app read
  // the file again and again.
  let loading: Promise<StoredModels> | undefined;
  const load = () =>
    (loading ??= document.read().then((read) => {
      const stored =
        read.embedded === EMBEDDED_FINGERPRINT
          ? read
          : { ...MODELS_FILE.initial };
      tell(stored, stored.readAt, null);
      return stored;
    }));
  const tell = (
    { file }: StoredModels,
    at: number | null,
    outcome: ModelsFileRead | null,
  ) => {
    teller.modelsFile({
      inUse: validModels(file) ? "stored" : "embedded",
      lastRead: at === null ? null : { at, outcome },
    });
  };

  const read = async (stored: StoredModels) => {
    const result = await http
      .send({ method: "GET", url: MODELS_URL, timeoutMs: 10_000 })
      .catch(() => null);
    const at = clock.now();
    if (result?.type !== "response") {
      tell(stored, at, failedRead(result));
      return;
    }
    stored.readAt = at;
    const models = modelsIn(result);
    if (models) stored.file = models as unknown as JsonValue;
    tell(stored, at, answeredRead(result, models));
    await document.write(stored);
  };
  let reading: Promise<void> | undefined;

  return {
    async get() {
      // An older app may have stored it, so it is validated again.
      return validModels((await load()).file) ?? EMBEDDED_MODELS;
    },
    async refresh(minIntervalMs = DAY_MS) {
      const stored = await load();
      if (!hasPassed(minIntervalMs, stored.readAt, clock)) return;
      await (reading ??= read(stored).finally(() => {
        reading = undefined;
      }));
    },
  };
}

/** Null for a request that was not sent. */
function failedRead(
  result: Exclude<HttpResult, HttpResponse> | null,
): ModelsFileRead {
  // This request needs no key.
  return result === null || result.type === "no-key"
    ? { type: "not-sent" }
    : { type: result.type };
}

function answeredRead(
  { status }: HttpResponse,
  models: ModelsFile | null,
): ModelsFileRead {
  if (status !== 200) return { type: "status", status };
  return { type: models ? "valid" : "invalid" };
}

function modelsIn({ status, body }: HttpResponse): ModelsFile | null {
  if (status !== 200) return null;
  try {
    return validModels(JSON.parse(body));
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
