/** What `diagnostics.rs` sends. Keep both sides equal. */
export interface DiagnosticsSnapshot {
  holdThresholdMs: number;
  hook: HookStatus;
  slowestCallbackMicros: number;
  dictating: boolean;
  /** Newest first. */
  gestures: GestureEntry[];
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
