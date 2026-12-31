import { cleanUp } from "./cleanup";
import type { CleanupNotice } from "./cleanup-notice";
import type { CurrentModels } from "./current-models";
import { transcribeForUser } from "./dictation-language";
import type { Dictionary } from "./dictionary";
import type { HistoryStore } from "./history";
import type { ModelStatus, ModelStatusStore } from "./model-status";
import type { ModelsFile } from "./models";
import type { Ports } from "./ports";
import { promptOf } from "./prompt";
import type { SettingsStore } from "./settings";
import { DAY_MS, HOUR_MS } from "./time";
import type { DictationTrace, Teller } from "./trace";
import { transcribe, type DictationError } from "./transcription";

/** A finished recording of a Ditado. */
export interface Recording {
  /** What the HTTP adapter takes as `fileRef`. */
  audioRef: string;
  /** How long the user spoke. */
  durationMs: number;
  /**
   * Whether it may have no voice, by how loud it is. Then a text that Groq seems
   * to have invented counts as nothing heard. Without it, every text counts.
   */
  quiet?: boolean;
}

/** The platform changes `cancelled` when the user cancels the Ditado. */
export interface Cancellation {
  readonly cancelled: boolean;
}

/** Why there is no result of a Ditado: the user no longer wants it. */
export class DictationCancelled extends Error {
  override name = "DictationCancelled";
}

export type DictationResult = DictatedText | DictationError;

export interface DictatedText {
  type: "text";
  /** The text to insert. Empty when no words were heard, also if Groq invented some. */
  text: string;
  /** The text before the Limpeza, with the Formas ouvidas replaced. */
  rawText: string;
  /** The Whisper code of the language, such as `pt`: one of the user's. */
  language: string;
  /** Whether `text` went through the Limpeza. */
  cleaned: boolean;
  /** What to tell the user. */
  warnings: DictationWarning[];
  /**
   * The item of the Histórico with this text. Without it, there is none. If the
   * user cancels the Ditado after this result, the platform deletes the item.
   */
  historyId?: number;
}

export type DictationWarning =
  /** "Inserido sem Limpeza": the Limpeza failed, and `text` is the raw text. */
  | "inserted-without-cleanup"
  /**
   * "Limpeza indisponível no momento. O texto entra sem Limpeza.": Groq has no
   * model of the Limpeza any more. It comes with the other one, once a day.
   */
  | "cleanup-unavailable";

/** What the Ditados of a core share. */
export interface DictationDependencies {
  ports: Ports;
  models: CurrentModels;
  settings: SettingsStore;
  modelStatus: ModelStatusStore;
  cleanupNotice: CleanupNotice;
  dictionary: Dictionary;
  history: HistoryStore;
  teller: Teller;
}

/** What one Ditado knows and learns of the models. */
interface DictationModels {
  models: ModelsFile;
  status: ModelStatus;
  trace: DictationTrace;
}

/** Turns the speech in a recording into the text to insert. */
export async function processDictation(
  dependencies: DictationDependencies,
  recording: Recording,
  cancellation: Cancellation,
): Promise<DictationResult> {
  const trace = dependencies.teller.dictation();
  dependencies.history.deleteExpired();
  const models = await dependencies.models.get();
  const status = await dependencies.modelStatus.read(models);
  try {
    return await dictate(
      dependencies,
      { models, status, trace },
      recording,
      cancellation,
    );
  } finally {
    trace.ended();
    await status.save();
    // In the background: a newer file only helps the next Ditado.
    const isWithoutModels = status.stepsWithoutModels.size > 0;
    void dependencies.models.refresh(isWithoutModels ? HOUR_MS : DAY_MS);
  }
}

async function dictate(
  {
    ports,
    settings,
    cleanupNotice,
    dictionary,
    history,
  }: DictationDependencies,
  { models, status, trace }: DictationModels,
  { audioRef, durationMs, quiet = false }: Recording,
  cancellation: Cancellation,
): Promise<DictationResult> {
  const stopIfCancelled = () => {
    if (cancellation.cancelled) throw new DictationCancelled();
  };
  const terms = await dictionary.forDictation();
  const prompt = promptOf(terms.spellings);
  const transcription = await transcribeForUser(
    await settings.languages(),
    async (language) => {
      const transcription = await transcribe(
        ports,
        {
          step: "transcription",
          choices: models.transcription,
          status,
          trace: trace.transcription,
          stopIfCancelled,
        },
        { audioRef, durationMs, quiet, language, prompt },
      );
      stopIfCancelled();
      return transcription;
    },
  );
  if (transcription.type !== "transcribed") return transcription;

  const { language } = transcription;
  const rawText = terms.correct(transcription.text);
  if (rawText === "") {
    // Nothing was heard, so there is nothing to clean up or to insert.
    return {
      type: "text",
      text: "",
      rawText,
      language,
      cleaned: false,
      warnings: [],
    };
  }

  const cleanedText = await cleanUp(
    ports,
    {
      step: "cleanup",
      choices: models.cleanup,
      status,
      trace: trace.cleanup,
      stopIfCancelled,
    },
    { text: rawText, language, durationMs, spellings: terms.spellings },
  );
  stopIfCancelled();
  const cleaned = cleanedText !== null;
  const warnings = cleaned
    ? []
    : await warningsWithoutCleanup(cleanupNotice, status);

  // Every Ditado with words ends here, with or without the Limpeza.
  const texts = { text: cleanedText ?? rawText, rawText, language, cleaned };
  const isKept = await history.takesTexts();
  // From here to the result nothing waits, so no cancellation is missed.
  stopIfCancelled();
  dictionary.noteUse(texts.text);
  return {
    type: "text",
    ...texts,
    warnings,
    ...(isKept && { historyId: history.add(texts) }),
  };
}

/** For after the Limpeza, which finds out whether it has any model left. */
async function warningsWithoutCleanup(
  cleanupNotice: CleanupNotice,
  status: ModelStatus,
): Promise<DictationWarning[]> {
  const isUnavailable =
    status.stepsWithoutModels.has("cleanup") && (await cleanupNotice.take());
  return isUnavailable
    ? ["inserted-without-cleanup", "cleanup-unavailable"]
    : ["inserted-without-cleanup"];
}
