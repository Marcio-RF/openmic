/**
 * What a platform may show to who develops the app: which model served each step
 * of a Ditado, and which models file is in use.
 *
 * Only names of models, fixed types, statuses and times. Never the body of an
 * answer, the message of an error, what the user said, a prompt or the key.
 */
export type Diagnosis =
  /** A Ditado ended, with a text or without one. */
  | { type: "dictation"; dictation: DictationDiagnosis }
  /** The models file was loaded, or a read of the repository ended. */
  | { type: "models-file"; modelsFile: ModelsFileDiagnosis };

export interface DictationDiagnosis {
  transcription: StepDiagnosis;
  /** The Limpeza. */
  cleanup: StepDiagnosis;
}

export type StepDiagnosis =
  /** The step did not happen, which is not a failure. */
  | { type: "not-run" }
  | {
      type: "run";
      /** Why the default model was not asked. Null if it was. */
      defaultSkipped: SkippedModel | null;
      /** In the order of the requests. */
      failures: FailedTry[];
      /** Null if no model gave a result that serves. */
      answeredBy: AskedModel | null;
    };

export interface AskedModel {
  model: string;
  role: "default" | "reserve";
}

export interface SkippedModel {
  model: string;
  /** Marked as offline, or at its usage limit. */
  because: "offline" | "limit";
}

export interface FailedTry extends AskedModel {
  failure: TryFailure;
}

export type TryFailure =
  | { type: "timeout" }
  | { type: "network-error" }
  | { type: "no-key" }
  /** The platform could not send the request. */
  | { type: "not-sent" }
  | { type: "status"; status: number }
  /** A 200 that cannot be read, is empty or was cut short. */
  | { type: "unusable" };

export interface ModelsFileDiagnosis {
  /** The last valid file of the repository, or the copy that comes with the app. */
  inUse: "stored" | "embedded";
  /** Null while there was none. One that was not due does not count. */
  lastRead: {
    /** Milliseconds since the Unix epoch. */
    at: number;
    /** Null for a read of before the app opened: only its time is stored. */
    outcome: ModelsFileRead | null;
  } | null;
}

export type ModelsFileRead =
  | { type: "valid" }
  | { type: "invalid" }
  | { type: "status"; status: number }
  | { type: "network-error" }
  | { type: "timeout" }
  | { type: "not-sent" };

/** The core does not wait for it, and ignores its errors. */
export type OnDiagnosis = (diagnosis: Diagnosis) => void | Promise<void>;
