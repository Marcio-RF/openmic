import { fixedModels, repositoryModels } from "./current-models";
import {
  processDictation,
  type DictationResult,
  type Recording,
} from "./dictation";
import { validateKey, type KeyState } from "./key";
import type { ModelsFile } from "./models";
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
  /**
   * For each start of the app. Reads `models.v1.json` from the repository, at
   * most once a day, and uses it from the next Ditado on. Never rejects.
   */
  refreshModels(): Promise<void>;
}

/** With a models file, the core uses only that one and never reads another. */
export function createCore(ports: Ports, modelsFile?: ModelsFile): Core {
  const models = modelsFile ? fixedModels(modelsFile) : repositoryModels(ports);
  return {
    validateKey: () => validateKey(ports),
    processDictation: async (recording) =>
      processDictation(ports, await models.get(), recording),
    refreshModels: () => models.refresh(),
  };
}
