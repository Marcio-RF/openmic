/** What `diagnostics.rs` sends. Keep both sides equal. */
export interface DiagnosticsSnapshot {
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

export type Gesture =
  | { kind: "started"; pressedLast: Modifier }
  | { kind: "handsFree"; heldMs: number; releasedFirst: Modifier }
  | {
      kind: "finished";
      by: "tap" | "hold";
      heldMs: number;
      releasedFirst: Modifier;
    }
  | {
      kind: "cancelled";
      by: "otherKey" | "esc" | "lostRelease";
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

/** What `insertion.rs` tells about one attempt. */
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
