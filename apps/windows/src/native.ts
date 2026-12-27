/**
 * All the commands and events of the app that cross between Rust and the
 * webview. Nothing else calls `invoke` or `listen`, and the callers see no name
 * of a command, argument or event.
 *
 * The functions are in the order of the list in `main.rs`. A command that fails
 * rejects with the error that Rust gave, as its type here says. The tests of
 * both sides read the same examples of each type, in `wire/`.
 */
import type { HttpRequest, HttpResult } from "@openmic/core";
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

// Diagnostics window

export interface Snapshot {
  holdThresholdMs: number;
  hook: HookStatus;
  slowestCallbackMicros: number;
  dictating: boolean;
  /** Newest first. */
  gestures: GestureEntry[];
  /** Whether a finished gesture inserts the test text. Off at each start. */
  insertOnGesture: boolean;
  pasteWith: PasteWith;
  /** The last attempt to insert the test text. Null before the first one. */
  insertion: Insertion | null;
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

/** Automatic is Ctrl+Shift+V in Windows Terminal, and Ctrl+V elsewhere. */
export type PasteWith = "automatic" | Shortcut;

export type Insertion =
  | { status: "waiting" }
  | { status: "running" }
  | { status: "done"; at: number; attempt: Attempt };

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
  /** The text is null when the app does not let it be read. */
  | { kind: "editable"; text: string | null };

export type Outcome =
  | { kind: "inserted" }
  | { kind: "unconfirmed"; because: { reason: Doubt } }
  | { kind: "refused"; because: { reason: Refusal; message?: string } };

export type Doubt = "unreadable" | "notSeen" | "focusChanged" | "notResponding";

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
  | "inputBlocked";

export const diagnostics = () => invoke<Snapshot>("diagnostics");

/** Calls `onChange` each time something changes. Resolves with how to stop. */
export const onDiagnostics = (onChange: (snapshot: Snapshot) => void) =>
  listen<Snapshot>("diagnostics", (event) => {
    onChange(event.payload);
  });

export const clearDiagnostics = (): Promise<void> =>
  invoke("clear_diagnostics");

export const setInsertOnGesture = (on: boolean): Promise<void> =>
  invoke("set_insert_on_gesture", { on });

export const setPasteWith = (pasteWith: PasteWith): Promise<void> =>
  invoke("set_paste_with", { pasteWith });

export const insertInFiveSeconds = (): Promise<void> =>
  invoke("insert_in_five_seconds");
