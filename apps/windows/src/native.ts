/**
 * All the commands and events of the app that cross between Rust and the
 * webview. Nothing else calls `invoke` or `listen`, and the callers see no name
 * of a command, argument or event.
 *
 * The functions are in the order of the list in `main.rs`. A command that fails
 * rejects with the error that Rust gave, as its type here says. The tests of
 * both sides read the same examples of each type, in `wire/`.
 */
import type {
  Correction,
  Diagnosis,
  DictationDiagnosis,
  DictationResult,
  HttpRequest,
  HttpResult,
  JsonValue,
  ModelsFileDiagnosis,
  Recording,
  Settings,
  SettingsChange,
} from "@openmic/core";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Language } from "./language";

// Every window

export const interfaceLanguage = () => invoke<Language>("interface_language");

// Settings window

/** All that the interface gets to know about the key. */
export interface SavedKey {
  last4: string;
}

export type KeyError =
  /** The text cannot be a key. */
  | "malformed"
  /** Windows did not read or save it. */
  | "vault";

/** Null when there is no key. Rejects with a `KeyError`. */
export const savedGroqKey = () => invoke<SavedKey | null>("saved_groq_key");

/** Rejects with a `KeyError`. */
export const saveGroqKey = (key: string) =>
  invoke<SavedKey>("save_groq_key", { key });

/** Rejects with an `HttpError`. */
export const sendHttp = (request: HttpRequest) =>
  invoke<HttpResult>("send_http", { request });

/** The language tag of the system, such as `pt-BR`. */
export const systemLanguage = () => invoke<string>("system_language");

/** Null when there is no document with that name. */
export const readDocument = (name: string) =>
  invoke<JsonValue>("read_document", { name });

export const writeDocument = (
  name: string,
  document: JsonValue,
): Promise<void> => invoke("write_document", { name, document });

/**
 * Leaves a text in the clipboard for the user to paste, on this PC only. Rejects
 * if Windows does not take it, which it can take seconds to say.
 */
export const copyText = (text: string): Promise<void> =>
  invoke("copy_text", { text });

/**
 * Asks the user where to save the file of an export. Resolves with whether it was
 * saved, which is `false` if the user cancels. Rejects if it could not be saved.
 */
export const saveDictionaryFile = (document: JsonValue) =>
  invoke<boolean>("save_dictionary_file", { document });

/** What came of the dialog to open a file. */
export type OpenedFile =
  | { kind: "cancelled" }
  /** Any JSON, which the core has to check. */
  | { kind: "opened"; content: JsonValue }
  | { kind: "notJson" }
  | { kind: "tooLarge" };

/** Asks the user for the file of an import. Rejects if it could not be read. */
export const openDictionaryFile = () =>
  invoke<OpenedFile>("open_dictionary_file");

/**
 * Makes the app follow the settings. Resolves with whether it starts with
 * Windows now.
 */
export const applySettings = (settings: Settings) =>
  invoke<boolean>("apply_settings", { settings });

/**
 * The user changed something in the tray, or moved the FAB. Rust waits for an
 * `applySettings` with it. Resolves with how to stop.
 */
export const onSettingsChange = (onChange: (change: SettingsChange) => void) =>
  listen<SettingsChange>("settings-change", (event) => {
    onChange(event.payload);
  });

/**
 * What the core hears about a Ditado. The ids only grow. `cancelled` may come
 * in any order with the others, or alone.
 */
export type DictationEvent =
  | { kind: "started"; id: number }
  | { kind: "stopped"; id: number; recording: Recording }
  | { kind: "cancelled"; id: number }
  /**
   * The user changed the field where a Ditado put its text, and is done with it.
   * It comes up to 30 seconds after the text, or when the next Ditado starts.
   */
  | { kind: "corrected"; correction: Correction };

/**
 * Each `stopped` waits for a `finishDictation`, unless it is cancelled. Resolves
 * with how to stop.
 */
export const onDictation = (onEvent: (event: DictationEvent) => void) =>
  listen<DictationEvent>("dictation", (event) => {
    onEvent(event.payload);
  });

/** `failed` is for when the core gave no result. It does not say why. */
export type DictationAnswer = DictationResult | { type: "failed" };

export const finishDictation = (
  id: number,
  answer: DictationAnswer,
): Promise<void> => invoke("finish_dictation", { id, answer });

/** For the diagnostics window. In production it does nothing. */
export const recordDiagnosis = (diagnosis: Diagnosis): Promise<void> =>
  invoke("record_diagnosis", { diagnosis });

/** The user tried to dictate without a key. Resolves with how to stop. */
export const onGroqKeyNeeded = (onNeeded: () => void) =>
  listen("groq-key-needed", onNeeded);

// Widget

export type WidgetState =
  /** Nothing is on the screen, because the user has no FAB. */
  | { kind: "idle" }
  /** At rest, on the screen. Its clicks and its drag stay in Rust. */
  | { kind: "fab" }
  | { kind: "recording" }
  /** The last seconds of the longest recording. */
  | { kind: "ending"; secondsLeft: number }
  /** `canCancel` is whether the ✕ would do something. */
  | { kind: "processing"; canCancel: boolean }
  /** The text is in the field. */
  | { kind: "done" }
  | { kind: "notice"; notice: Notice }
  /** It stays until the user does something about it. */
  | { kind: "error"; problem: Problem };

/** Something to know, but not to act on. It goes away by itself. */
export type Notice =
  /** The text is in the clipboard, and not in a field. */
  | "copied"
  /** The same, and the Limpeza failed. */
  | "copiedWithoutCleanup"
  /** The recording broke before the end, so the text is only of a part. */
  | "endMissing"
  /** There is no Ditado in a password field. */
  | "passwordField"
  /** The recording was too short, or had no voice. */
  | "nothingHeard"
  /** The Limpeza failed, and the text went in as it was heard. */
  | "insertedWithoutCleanup"
  /** The same, because Groq has no model of the Limpeza any more. */
  | "cleanupUnavailable";

/** What went wrong. The audio is kept, except when there is none. */
export type Problem =
  | { kind: "noConnection" }
  /**
   * The minutes until Groq takes requests again. Null if it did not say, or if
   * it already does.
   */
  | { kind: "rateLimited"; minutes: number | null }
  /** There is no key, or Groq does not take it. */
  | { kind: "keyRefused" }
  /** There is no text, for any other reason. */
  | { kind: "unavailable" }
  /** There was a text, but it is not in the field nor in the clipboard. */
  | { kind: "textLost" }
  /** It did not open, so nothing was recorded. */
  | { kind: "microphone" }
  /** The audio was not kept: the disk may be full. There is nothing to do. */
  | { kind: "recordingFailed" };

export const widgetState = () => invoke<WidgetState>("widget_state");

/** Calls `onChange` with each new state. Resolves with how to stop. */
export const onWidgetState = (onChange: (state: WidgetState) => void) =>
  listen<WidgetState>("widget-state", (event) => {
    onChange(event.payload);
  });

/**
 * How loud the user is speaking, from 0 to 1, many times a second during a
 * recording. Resolves with how to stop.
 */
export const onAudioLevel = (onLevel: (level: number) => void) =>
  listen<number>("audio-level", (event) => {
    onLevel(event.payload);
  });

/** Half of a click on the Widget, in the pixels of the monitor. */
export interface WidgetPress {
  down: boolean;
  x: number;
  y: number;
}

/**
 * The webview of the Widget gets no mouse events, because they would give it
 * the focus. Resolves with how to stop.
 */
export const onWidgetPress = (onPress: (press: WidgetPress) => void) =>
  listen<WidgetPress>("widget-press", (event) => {
    onPress(event.payload);
  });

/** The text goes to the field. It does nothing if there is no recording. */
export const finishRecording = (): Promise<void> => invoke("finish_recording");

/** It does nothing if there is no Ditado, or if the text already went. */
export const cancelDictation = (): Promise<void> => invoke("cancel_dictation");

/**
 * Tries again, or opens the settings that solve it. It does nothing if there is
 * no error.
 */
export const actOnError = (): Promise<void> => invoke("act_on_error");

/** Deletes the kept audio too. It does nothing if there is no error. */
export const discardError = (): Promise<void> => invoke("discard_error");

// Diagnostics window

export interface Snapshot {
  holdThresholdMs: number;
  hook: HookStatus;
  slowestCallbackMicros: number;
  dictating: boolean;
  /** Newest first. */
  gestures: GestureEntry[];
  /**
   * The last attempt to insert a text. Null before the first one, after a clear,
   * and after one that ended without a result.
   */
  insertion: Insertion | null;
  /**
   * The last Ditado that the core ended. Null before the first one, and after a
   * clear.
   */
  dictation: DictationDiagnosis | null;
  /** Null until the core tells. */
  modelsFile: ModelsFileDiagnosis | null;
}

export type HookStatus =
  | { status: "starting" }
  | { status: "listening" }
  | { status: "failed"; message: string };

export interface GestureEntry {
  id: number;
  /** Milliseconds since the Unix epoch. */
  at: number;
  gesture: Gesture;
}

export type Modifier = "ctrl" | "win";

export type FinishedBy = "tap" | "hold";

export type CancelledBy = "otherKey" | "esc" | "lostRelease";

export type Gesture =
  | { kind: "started"; pressedLast: Modifier }
  | { kind: "handsFree"; heldMs: number; releasedFirst: Modifier }
  | {
      kind: "finished";
      by: FinishedBy;
      heldMs: number;
      releasedFirst: Modifier;
    }
  | {
      kind: "cancelled";
      by: CancelledBy;
      /** Null when Ctrl+Win was not held. */
      heldMs: number | null;
    }
  | { kind: "escPassed" };

export type Shortcut = "ctrlV" | "ctrlShiftV";

export type Insertion =
  { status: "running" } | { status: "done"; at: number; attempt: Attempt };

export interface Attempt {
  /** Null when there was no window to insert into. */
  target: {
    app: string | null;
    windowClass: string;
    /** Null if unknown. */
    elevated: boolean | null;
  } | null;
  /** Null when the attempt did not get to know the field. */
  field: {
    controlType: string;
    className: string;
    content: FieldContent;
  } | null;
  /** Null when nothing was sent. */
  shortcut: Shortcut | null;
  outcome: Outcome;
}

export type FieldContent =
  | { kind: "password" }
  | { kind: "notEditable" }
  /** Whether the app lets its text be read. What it says stays in Rust. */
  | { kind: "editable"; readable: boolean };

export type Outcome =
  | { kind: "inserted" }
  | { kind: "unconfirmed"; because: { reason: Doubt } }
  | { kind: "refused"; because: { reason: Refusal; message?: string } };

export type Doubt =
  | "unreadable"
  | "noLongerReadable"
  | "notSeen"
  | "focusChanged"
  | "notResponding"
  | "unreadableTerminal";

export type Refusal =
  | "noWindow"
  | "elevated"
  | "elevationUnknown"
  | "shortcutHeld"
  | "notResponding"
  | "fieldFailed"
  | "notEditable"
  | "password"
  | "clipboardBusy"
  | "clipboardFailed"
  | "focusChanged"
  | "inputBlocked"
  | "cancelled"
  | "noShortcut";

export const diagnostics = () => invoke<Snapshot>("diagnostics");

/** Calls `onChange` each time something changes. Resolves with how to stop. */
export const onDiagnostics = (onChange: (snapshot: Snapshot) => void) =>
  listen<Snapshot>("diagnostics", (event) => {
    onChange(event.payload);
  });

export const clearDiagnostics = (): Promise<void> =>
  invoke("clear_diagnostics");
