import type {
  AskedModel,
  Diagnosis,
  DictationResult,
  ModelsFileDiagnosis,
  ModelsFileRead,
  Settings,
  SkippedModel,
  StepDiagnosis,
  TryFailure,
  WindowsSettings,
} from "@openmic/core";
import type {
  Attempt,
  CancelledBy,
  DictationAnswer,
  DictationEvent,
  Doubt,
  FieldContent,
  FinishedBy,
  Gesture,
  HookStatus,
  Insertion,
  KeyError,
  Modifier,
  Notice,
  OpenedFile,
  Outcome,
  Problem,
  Refusal,
  SavedKey,
  Shortcut,
  Snapshot,
  WidgetPress,
  WidgetState,
} from "../src/native.ts";
import attempt from "../wire/attempt.json";
import cancelledBy from "../wire/cancelled-by.json";
import diagnosis from "../wire/diagnosis.json";
import dictationAnswer from "../wire/dictation-answer.json";
import dictationEvent from "../wire/dictation-event.json";
import doubt from "../wire/doubt.json";
import fieldContent from "../wire/field-content.json";
import finishedBy from "../wire/finished-by.json";
import gesture from "../wire/gesture.json";
import hookStatus from "../wire/hook-status.json";
import insertion from "../wire/insertion.json";
import keyError from "../wire/key-error.json";
import modelRole from "../wire/model-role.json";
import modelsFileRead from "../wire/models-file-read.json";
import modelsInUse from "../wire/models-in-use.json";
import modifier from "../wire/modifier.json";
import notice from "../wire/notice.json";
import openedFile from "../wire/opened-file.json";
import outcome from "../wire/outcome.json";
import problem from "../wire/problem.json";
import refusal from "../wire/refusal.json";
import savedKey from "../wire/saved-key.json";
import settings from "../wire/settings.json";
import settingsChange from "../wire/settings-change.json";
import shortcut from "../wire/shortcut.json";
import skipReason from "../wire/skip-reason.json";
import snapshot from "../wire/snapshot.json";
import stepDiagnosis from "../wire/step-diagnosis.json";
import tryFailure from "../wire/try-failure.json";
import widgetPress from "../wire/widget-press.json";
import widgetState from "../wire/widget-state.json";

/**
 * The fixtures in `wire/`, which the Rust tests compare with what Rust sends.
 * TypeScript reads the texts of a JSON file as `string`, so the types are
 * given here. It only compiles if the entries are exactly the variants.
 */
const variants =
  <Variant extends string, Value = Variant>() =>
  <File extends Record<Variant, unknown>>(
    file: File & Record<Exclude<keyof File, Variant>, never>,
  ) =>
    file as unknown as Record<Variant, Value>;

export const modifiers = variants<Modifier>()(modifier);
export const waysToFinish = variants<FinishedBy>()(finishedBy);
export const waysToCancel = variants<CancelledBy>()(cancelledBy);
export const gestures = variants<Gesture["kind"], Gesture>()(gesture);
export const hookStatuses = variants<HookStatus["status"], HookStatus>()(
  hookStatus,
);

export const shortcuts = variants<Shortcut>()(shortcut);
export const contents = variants<FieldContent["kind"], FieldContent>()(
  fieldContent,
);
export const doubts = variants<Doubt, Because<"unconfirmed">>()(doubt);
export const refusals = variants<Refusal, Because<"refused">>()(refusal);
export const outcomes = variants<Outcome["kind"], Outcome>()(outcome);
export const insertions = variants<Insertion["status"], Insertion>()(insertion);

type Because<Kind extends Outcome["kind"]> = Extract<
  Outcome,
  { kind: Kind; because: unknown }
>["because"];

export const dictationEvents = variants<DictationEvent["kind"]>()(
  dictationEvent,
) as unknown as {
  [Kind in DictationEvent["kind"]]: Extract<DictationEvent, { kind: Kind }>;
};

export const widgetStates = variants<WidgetState["kind"], WidgetState>()(
  widgetState,
);

export const notices = variants<Notice>()(notice);

export const problems = variants<Problem["kind"], Problem>()(problem);

/** The results of the core are in its own `wire/`. */
export const answersWithoutResult = variants<
  Exclude<DictationAnswer["type"], DictationResult["type"]>,
  DictationAnswer
>()(dictationAnswer);

export const diagnoses = variants<Diagnosis["type"], Diagnosis>()(diagnosis);
export const steps = variants<StepDiagnosis["type"], StepDiagnosis>()(
  stepDiagnosis,
);
export const modelRoles = variants<AskedModel["role"]>()(modelRole);
export const skipReasons = variants<SkippedModel["because"]>()(skipReason);
export const tryFailures = variants<TryFailure["type"], TryFailure>()(
  tryFailure,
);
export const filesInUse = variants<ModelsFileDiagnosis["inUse"]>()(modelsInUse);
export const modelsFileReads = variants<
  ModelsFileRead["type"],
  ModelsFileRead
>()(modelsFileRead);

export const openedFiles = variants<OpenedFile["kind"], OpenedFile>()(
  openedFile,
);

export const keyErrors = variants<KeyError>()(keyError);

// These are not variants of a type, only examples of it.
export const attempts = attempt as Record<keyof typeof attempt, Attempt>;
export const snapshots = snapshot as Record<keyof typeof snapshot, Snapshot>;
export const widgetPresses: Record<keyof typeof widgetPress, WidgetPress> =
  widgetPress;
export const savedKeys: Record<keyof typeof savedKey, SavedKey> = savedKey;
export const settingsExamples: Record<keyof typeof settings, Settings> =
  settings;
/** Each one is the part of a `SettingsChange` that is of Windows. */
export const windowsChanges: Record<
  keyof typeof settingsChange,
  Partial<WindowsSettings>
> = settingsChange;
