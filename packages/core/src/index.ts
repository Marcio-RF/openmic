import {
  processDictation,
  type DictationResult,
  type Recording,
} from "./dictation";
import { validateKey, type KeyState } from "./key";
import { EMBEDDED_MODELS, type ModelsFile } from "./models";
import type { Ports } from "./ports";

export type {
  DictatedText,
  DictationError,
  DictationResult,
  DictationWarning,
  Recording,
} from "./dictation";
export type { JsonValue } from "./json";
export type { KeyState } from "./key";
export { parseModels } from "./models";
export type { ModelsFile } from "./models";
export type * from "./ports";

export interface Core {
  /** Checks with Groq the key that the platform has saved. */
  validateKey(): Promise<KeyState>;
  /**
   * Gives the text of a Ditado, or why there is none. Like the HTTP port, it
   * rejects with an `HttpError` when the request could not be sent at all.
   */
  processDictation(recording: Recording): Promise<DictationResult>;
}

/** The ports that some operation uses. The others join with their first use. */
export type CorePorts = Pick<Ports, "http" | "system">;

export function createCore(
  ports: CorePorts,
  models: ModelsFile = EMBEDDED_MODELS,
): Core {
  return {
    validateKey: () => validateKey(ports),
    processDictation: (recording) => processDictation(ports, models, recording),
  };
}
