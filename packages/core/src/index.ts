import { cleanupNotice } from "./cleanup-notice";
import { learnFrom, type Correction } from "./correction";
import { fixedModels, repositoryModels } from "./current-models";
import {
  type Cancellation,
  processDictation,
  type DictationResult,
  type Recording,
} from "./dictation";
import type { OnDiagnosis } from "./diagnosis";
import {
  dictionaryStore,
  type Term,
  type TermChange,
  type TermInput,
} from "./dictionary";
import {
  exportDictionary,
  importDictionary,
  type DictionaryFile,
  type DictionaryImport,
} from "./dictionary-file";
import { historyStore, type HistoryItem } from "./history";
import { validateKey, type KeyState } from "./key";
import { modelStatusStore } from "./model-status";
import type { ModelsFile } from "./models";
import type { JsonValue } from "./json";
import type { Ports } from "./ports";
import { settingsStore, type Settings, type SettingsChange } from "./settings";
import { tellerOf } from "./trace";

export type * from "./diagnosis";
export type { Correction } from "./correction";
export { DictationCancelled } from "./dictation";
export type {
  Cancellation,
  DictatedText,
  DictationResult,
  DictationWarning,
  Recording,
} from "./dictation";
export type { Term, TermChange, TermInput, TermRefusal } from "./dictionary";
export type {
  DictionaryFile,
  DictionaryImport,
  ImportRefusal,
} from "./dictionary-file";
export type { HistoryItem } from "./history";
export type { JsonValue } from "./json";
export type { KeyState } from "./key";
export { VERIFIED_LANGUAGES, WHISPER_LANGUAGES } from "./languages";
export { parseModels } from "./models";
export type { ModelsFile } from "./models";
export { checkPorts, type PortCheck } from "./port-check";
export type * from "./ports";
export type {
  FabPosition,
  AndroidSettings,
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
   *
   * To turn the Histórico off also deletes all that it has, first. If it rejects
   * then, it is still on, but may already be empty: `history` tells.
   */
  changeSettings(change: SettingsChange): Promise<Settings>;
  /**
   * The Termos of the user, in the order they came in. Like the changes below,
   * it rejects when the stored Dicionário cannot be read, and leaves it as it is.
   * A Ditado goes on without the Termos then.
   */
  dictionary(): Promise<Term[]>;
  /** Stores a Termo that the user wrote, which counts from the next Ditado on. */
  addTerm(term: TermInput): Promise<TermChange>;
  /** Changes the Termo that has the spelling. */
  editTerm(change: { spelling: string; term: TermInput }): Promise<TermChange>;
  /** Gives the Termos that are left. */
  removeTerm(spelling: string): Promise<Term[]>;
  /** The Dicionário for a file, which the platform saves as JSON. */
  exportDictionary(): Promise<DictionaryFile>;
  /**
   * Adds the Termos of a file, which may have anything. A spelling that is
   * already there gets the Formas ouvidas of the file too. What `addTerm` would
   * refuse stays out alone, and an invalid file changes nothing.
   */
  importDictionary(file: JsonValue): Promise<DictionaryImport>;
  /**
   * For once the user is done with the field where a Ditado put its text. Gives
   * the Termos aprendidos, already stored: the dictated words that now have
   * another spelling, and that are not common or short. Rejects when the
   * Dicionário cannot be read or written.
   */
  observeCorrection(correction: Correction): Promise<Term[]>;
  /**
   * The Histórico, with the newest Ditado first. It has what the Ditados that
   * already gave their result left there.
   *
   * Also for each start of the app, because it deletes the Ditados that are too
   * old, as each new Ditado does. Rejects when it cannot be read.
   */
  history(): Promise<HistoryItem[]>;
  /** Does nothing if the item is no longer there. */
  deleteHistoryItem(id: number): Promise<void>;
  /** Also deletes a Histórico that cannot be read. */
  clearHistory(): Promise<void>;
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
  const dictionary = dictionaryStore(ports);
  const settings = settingsStore(ports);
  const history = historyStore(ports, settings);
  const dictationDependencies = {
    ports,
    models,
    settings,
    modelStatus: modelStatusStore(ports),
    cleanupNotice: cleanupNotice(ports),
    dictionary,
    history,
    teller,
  };
  return {
    validateKey: () => validateKey(ports),
    processDictation: (recording, cancellation = { cancelled: false }) =>
      processDictation(dictationDependencies, recording, cancellation),
    refreshModels: () => models.refresh(),
    settings: () => settings.read(),
    changeSettings: (change) =>
      change.history === false
        ? history.turnOff(() => settings.change(change))
        : settings.change(change),
    dictionary: () => dictionary.list(),
    addTerm: (term) => dictionary.add(term, "manual"),
    editTerm: (change) => dictionary.edit(change),
    removeTerm: (spelling) => dictionary.remove(spelling),
    exportDictionary: () => exportDictionary(dictionary),
    importDictionary: (file) => importDictionary(dictionary, file),
    observeCorrection: (correction) => learnFrom(dictionary, correction),
    history: () => history.list(),
    deleteHistoryItem: (id) => history.deleteItem(id),
    clearHistory: () => history.clear(),
  };
}
