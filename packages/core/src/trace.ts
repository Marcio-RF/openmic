import type {
  AskedModel,
  Diagnosis,
  FailedTry,
  ModelsFileDiagnosis,
  OnDiagnosis,
  SkippedModel,
  StepDiagnosis,
  TryFailure,
} from "./diagnosis";
import type { Step } from "./models";
import type { HttpResult } from "./ports";

/** Follows what a step of a Ditado asks Groq for. */
export class StepTrace {
  #defaultSkipped: SkippedModel | null = null;
  readonly #failures: FailedTry[] = [];
  #answeredBy: AskedModel | null = null;

  skippedDefault(skipped: SkippedModel): void {
    this.#defaultSkipped = skipped;
  }

  /** It counts as a failure until `succeeded`. Null if it was not sent. */
  tried({ model, role }: AskedModel, result: HttpResult | null): void {
    // A Ditado may be transcribed again, and only the last answer serves.
    this.#answeredBy = null;
    this.#failures.push({ model, role, failure: failureOf(result) });
  }

  /** The last answer had what the step wanted. */
  succeeded(): void {
    const last = this.#failures.pop();
    if (last) this.#answeredBy = { model: last.model, role: last.role };
  }

  diagnosis(): StepDiagnosis {
    if (this.#failures.length === 0 && this.#answeredBy === null) {
      return { type: "not-run" };
    }
    return {
      type: "run",
      defaultSkipped: this.#defaultSkipped,
      failures: this.#failures,
      answeredBy: this.#answeredBy,
    };
  }
}

/** Never the body of the answer. */
function failureOf(result: HttpResult | null): TryFailure {
  if (result === null) return { type: "not-sent" };
  if (result.type !== "response") return { type: result.type };
  const { status } = result;
  return status === 200 ? { type: "unusable" } : { type: "status", status };
}

/** Follows a Ditado. */
export interface DictationTrace extends Readonly<Record<Step, StepTrace>> {
  /** Tells what happened, unless a newer Ditado already ended. */
  ended(): void;
}

/** Tells the platform what happened, if it wants to know. */
export interface Teller {
  /** For when a Ditado begins, because their order is that of these calls. */
  dictation(): DictationTrace;
  modelsFile(modelsFile: ModelsFileDiagnosis): void;
}

export function tellerOf(onDiagnosis?: OnDiagnosis): Teller {
  // Whatever the platform does with it, the core goes on.
  const tell = (diagnosis: Diagnosis) => {
    try {
      onDiagnosis?.(diagnosis)?.catch(() => undefined);
    } catch {
      // The same.
    }
  };
  let begun = 0;
  let newestEnded = 0;
  return {
    dictation() {
      const order = ++begun;
      const transcription = new StepTrace();
      const cleanup = new StepTrace();
      return {
        transcription,
        cleanup,
        ended() {
          if (order < newestEnded) return;
          newestEnded = order;
          tell({
            type: "dictation",
            dictation: {
              transcription: transcription.diagnosis(),
              cleanup: cleanup.diagnosis(),
            },
          });
        },
      };
    },
    modelsFile(modelsFile) {
      tell({ type: "models-file", modelsFile });
    },
  };
}
