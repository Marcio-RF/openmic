import type { WidgetState } from "../native";

/** What the Widget has on the screen. */
export interface View {
  state: WidgetState;
  /** The last levels of the audio, from 0 to 1, newest first. */
  levels: readonly number[];
}

export type Change = { state: WidgetState } | { level: number };

const SILENCE = [0, 0, 0] as const;

export const emptyView: View = { state: { kind: "idle" }, levels: SILENCE };

export function nextView(view: View, change: Change): View {
  if ("state" in change) return { state: change.state, levels: SILENCE };
  return {
    ...view,
    levels: [change.level, ...view.levels].slice(0, SILENCE.length),
  };
}
