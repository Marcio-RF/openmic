import { dispensableDocument, type DocumentDefinition } from "./documents";
import { isJsonObject, type JsonValue } from "./json";
import type { ModelsFile, Step } from "./models";
import type { Ports } from "./ports";
import { DAY_MS, hasPassed } from "./time";

// Types and not interfaces, which would not be a `JsonValue`.
type OfflineMark = {
  model: string;
  /** Milliseconds since the Unix epoch. */
  markedAt: number;
};

type StatusData = {
  /** The models that Groq answered it does not have, of any step. */
  offline: OfflineMark[];
  /** Until when the default model of the Limpeza is at its limit. */
  cleanupLimit: {
    model: string;
    /** Milliseconds since the Unix epoch. */
    until: number;
  } | null;
};

const MODEL_STATUS: DocumentDefinition<StatusData> = {
  name: "model-status",
  initial: { offline: [], cleanupLimit: null },
  isValid: (data) =>
    isJsonObject(data) &&
    Array.isArray(data.offline) &&
    data.offline.every(isOfflineMark) &&
    isCleanupLimit(data.cleanupLimit),
  migrations: [
    // The marks were only the models. Without a time, they count as expired.
    (data) =>
      isJsonObject(data)
        ? { offline: [], cleanupLimit: data.cleanupLimit ?? null }
        : data,
  ],
};

function isOfflineMark(mark: JsonValue): boolean {
  return (
    isJsonObject(mark) &&
    typeof mark.model === "string" &&
    typeof mark.markedAt === "number"
  );
}

function isCleanupLimit(limit: JsonValue | undefined): boolean {
  return (
    limit === null ||
    (isJsonObject(limit) &&
      typeof limit.model === "string" &&
      typeof limit.until === "number")
  );
}

/**
 * What the core knows about the models that Groq did not serve. It only saves
 * requests that would fail, so a storage that fails never stops a Ditado.
 */
export class ModelStatus {
  readonly #ports: Pick<Ports, "storage" | "clock">;
  readonly #data: StatusData;
  #changed = false;
  readonly #stepsWithoutModels = new Set<Step>();

  private constructor(
    ports: Pick<Ports, "storage" | "clock">,
    data: StatusData,
  ) {
    this.#ports = ports;
    this.#data = data;
  }

  /**
   * The mark of a model lasts a day, so that the default one is tried again, or
   * until the models file no longer has it.
   */
  static async read(
    ports: Pick<Ports, "storage" | "clock">,
    { transcription, cleanup }: ModelsFile,
  ): Promise<ModelStatus> {
    const data = await dispensableDocument(ports.storage, MODEL_STATUS).read();
    const inTheFile = [
      transcription.default,
      transcription.reserve,
      cleanup.default,
      cleanup.reserve,
    ].map(({ model }) => model);
    const offline = data.offline.filter(
      ({ model, markedAt }) =>
        inTheFile.includes(model) && !hasPassed(DAY_MS, markedAt, ports.clock),
    );
    const status = new ModelStatus(ports, { ...data, offline });
    status.#changed = offline.length < data.offline.length;
    return status;
  }

  /** Whether it makes sense to ask Groq for this model now. */
  isAvailable(model: string): boolean {
    const { cleanupLimit } = this.#data;
    const isLimited =
      cleanupLimit?.model === model &&
      this.#ports.clock.now() < cleanupLimit.until;
    return !this.#isOffline(model) && !isLimited;
  }

  #isOffline(model: string): boolean {
    return this.#data.offline.some((mark) => mark.model === model);
  }

  markOffline(model: string): void {
    if (this.#isOffline(model)) return;
    this.#data.offline.push({ model, markedAt: this.#ports.clock.now() });
    this.#changed = true;
  }

  /** Both models are marked, and the last answer was that again. */
  get stepsWithoutModels(): ReadonlySet<Step> {
    return this.#stepsWithoutModels;
  }

  /** For when Groq no longer has the reserve of the step. */
  noteReserveGone(step: Step, preferred: string): void {
    // One at its limit comes back.
    if (this.#isOffline(preferred)) {
      this.#stepsWithoutModels.add(step);
    }
  }

  limitCleanup(model: string, seconds: number): void {
    const until = this.#ports.clock.now() + seconds * 1_000;
    this.#data.cleanupLimit = { model, until };
    this.#changed = true;
  }

  async save(): Promise<void> {
    if (!this.#changed) return;
    // If it fails, the next Ditado finds out again.
    await dispensableDocument(this.#ports.storage, MODEL_STATUS).write(
      this.#data,
    );
  }
}
