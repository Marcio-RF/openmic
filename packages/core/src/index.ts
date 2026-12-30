import { cleanupNotice } from "./cleanup-notice";
import { fixedModels, repositoryModels } from "./current-models";
import {
  type Cancellation,
  processDictation,
  type DictationResult,
  type Recording,
} from "./dictation";
import type { OnDiagnosis } from "./diagnosis";
import { validateKey, type KeyState } from "./key";
import { modelStatusStore } from "./model-status";
import type { ModelsFile } from "./models";
import type { Ports } from "./ports";
import { settingsStore, type Settings, type SettingsChange } from "./settings";
import { tellerOf } from "./trace";

export type * from "./diagnosis";
export { DictationCancelled } from "./dictation";
export type {
  Cancellation,
  DictatedText,
  DictationResult,
  DictationWarning,
  Recording,
} from "./dictation";
export type { JsonValue } from "./json";
export type { KeyState } from "./key";
export { VERIFIED_LANGUAGES, WHISPER_LANGUAGES } from "./languages";
export { parseModels } from "./models";
export type { ModelsFile } from "./models";
export { checkPorts, type PortCheck } from "./port-check";
export type * from "./ports";
export type {
  FabPosition,
  Settings,
  SettingsChange,
  WindowsSettings,
} from "./settings";
export type { DictationError } from "./transcription";

export interface Core {
  /** Checks with Groq the key that the platform has saved. */
  validateKey(): Promise<KeyState>;
  /**
   * Gives the text of a Ditado, or why there is none. Like the HTTP port, it
   * rejects with an `HttpError` when the request could not be sent at all.
   *
   * Rejects with a `DictationCancelled` if it was cancelled meanwhile. It asks
   * nothing more of Groq then, but does not stop a request on its way.
   */
  processDictation(
    recording: Recording,
    cancellation?: Cancellation,
  ): Promise<DictationResult>;
  /**
   * For each start of the app: every Ditado already asks for it when it ends.
   * Reads `models.v1.json` from the repository, at most once a day, and uses it
   * from the next Ditado on. A try without an answer does not count. Never
   * rejects.
   */
  refreshModels(): Promise<void>;
  /** Rejects when the stored settings cannot be read. */
  settings(): Promise<Settings>;
  /**
   * Stores the change and gives all the settings. If it rejects, they are as
   * they were. A list of languages that is empty, repeats one or has one that is
   * not of `WHISPER_LANGUAGES` is an `InvalidSettingsError`.
   */
  changeSettings(change: SettingsChange): Promise<Settings>;
}

/**
 * With a models file, the core uses only that one and never reads another.
 * `onDiagnosis` changes nothing of what the core does.
 */
export function createCore(
  ports: Ports,
  modelsFile?: ModelsFile,
  onDiagnosis?: OnDiagnosis,
): Core {
  const teller = tellerOf(onDiagnosis);
  const models = modelsFile
    ? fixedModels(modelsFile)
    : repositoryModels(ports, teller);
  const settings = settingsStore(ports);
  const dictationDependencies = {
    ports,
    models,
    settings,
    modelStatus: modelStatusStore(ports),
    cleanupNotice: cleanupNotice(ports),
    teller,
  };
  return {
    validateKey: () => validateKey(ports),
    processDictation: (recording, cancellation = { cancelled: false }) =>
      processDictation(dictationDependencies, recording, cancellation),
    refreshModels: () => models.refresh(),
    settings: () => settings.read(),
    changeSettings: (change) => settings.change(change),
  };
}
