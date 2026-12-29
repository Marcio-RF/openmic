import { dispensableDocument, type DocumentDefinition } from "./documents";
import { isJsonObject, type JsonValue } from "./json";
import type { ModelsFile, Step } from "./models";
import type { ClockPort, Ports } from "./ports";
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

/** Applies to the stored data something that a Ditado learned. */
type Change = (data: StatusData) => void;

/** The document, which the Ditados that overlap share. */
export interface ModelStatusStore {
  /** What is known when a Ditado starts. */
  read(models: ModelsFile): Promise<ModelStatus>;
}

/**
 * It only saves requests that would fail, so a storage that fails never stops a
 * Ditado.
 */
export function modelStatusStore({
  storage,
  clock,
}: Pick<Ports, "storage" | "clock">): ModelStatusStore {
  const document = dispensableDocument(storage, MODEL_STATUS);
  // One save at a time, so that none is lost.
  let last = Promise.resolve();

  async function apply(changes: readonly Change[]): Promise<void> {
    // Another Ditado may have stored something since this one started.
    const data = await document.read();
    for (const change of changes) change(data);
    // If it fails, the next Ditado finds out again.
    await document.write(data);
  }

  return {
    async read(models) {
      const data = await document.read();
      return new ModelStatus(clock, data, models, (changes) => {
        last = last.then(() => apply(changes));
        return last;
      });
    },
  };
}

/** What a Ditado knows about the models that Groq did not serve. */
export class ModelStatus {
  readonly #clock: ClockPort;
  readonly #data: StatusData;
  readonly #store: (changes: readonly Change[]) => Promise<void>;
  /** What this Ditado learned, which is all that it saves. */
  readonly #changes: Change[] = [];
  readonly #stepsWithoutModels = new Set<Step>();

  /**
   * The mark of a model lasts a day, so that the default one is tried again, or
   * until the models file no longer has it.
   */
  constructor(
    clock: ClockPort,
    data: StatusData,
    { transcription, cleanup }: ModelsFile,
    store: (changes: readonly Change[]) => Promise<void>,
  ) {
    this.#clock = clock;
    this.#data = data;
    this.#store = store;
    const inTheFile = [
      transcription.default,
      transcription.reserve,
      cleanup.default,
      cleanup.reserve,
    ].map(({ model }) => model);
    const over = data.offline.filter(
      ({ model, markedAt }) =>
        !inTheFile.includes(model) || hasPassed(DAY_MS, markedAt, clock),
    );
    if (over.length > 0) this.#forget(over);
  }

  /** A newer mark of the same model, from another Ditado, is not forgotten. */
  #forget(marks: OfflineMark[]): void {
    this.#learn((data) => {
      data.offline = data.offline.filter(
        ({ model, markedAt }) =>
          !marks.some(
            (mark) => mark.model === model && mark.markedAt === markedAt,
          ),
      );
    });
  }

  #learn(change: Change): void {
    change(this.#data);
    this.#changes.push(change);
  }

  /** Whether it makes sense to ask Groq for this model now. */
  isAvailable(model: string): boolean {
    const { cleanupLimit } = this.#data;
    const isLimited =
      cleanupLimit?.model === model && this.#clock.now() < cleanupLimit.until;
    return !this.#isOffline(model) && !isLimited;
  }

  #isOffline(model: string): boolean {
    return this.#data.offline.some((mark) => mark.model === model);
  }

  markOffline(model: string): void {
    if (this.#isOffline(model)) return;
    const markedAt = this.#clock.now();
    this.#learn(({ offline }) => {
      const stored = offline.find((mark) => mark.model === model);
      if (stored) stored.markedAt = Math.max(stored.markedAt, markedAt);
      else offline.push({ model, markedAt });
    });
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
    const until = this.#clock.now() + seconds * 1_000;
    this.#learn((data) => {
      const stored = data.cleanupLimit;
      data.cleanupLimit = {
        model,
        until: stored?.model === model ? Math.max(stored.until, until) : until,
      };
    });
  }

  async save(): Promise<void> {
    if (this.#changes.length > 0) await this.#store(this.#changes);
  }
}
