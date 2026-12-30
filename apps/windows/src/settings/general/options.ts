import type { Core, Settings, SettingsChange } from "@openmic/core";
import type { applySettings, onSettingsChange } from "../../native";

export interface OptionsPorts {
  /** Keeps the settings. */
  core: Pick<Core, "settings" | "changeSettings">;
  /** Follows them. */
  applySettings: typeof applySettings;
  onSettingsChange: typeof onSettingsChange;
}

export type OptionsState =
  | { type: "loading" }
  /** The app goes on without them, and they cannot be changed. */
  | { type: "unreadable" }
  | {
      type: "ready";
      settings: Settings;
      /** What Windows has, which may not be what the user chose. */
      startsWithWindows: boolean;
      /** The last change, if it did not work. Each section tells of its own. */
      failed: SettingsChange | null;
    };

/** The options of the user, from any window, the tray or the FAB. */
export interface Options {
  /** The same object until something changes. */
  state: () => OptionsState;
  /** Returns how to stop. */
  subscribe: (onChange: () => void) => () => void;
  /** Once, when the app opens: it then follows the options. Never rejects. */
  start: () => Promise<void>;
  /** Never rejects. */
  change: (change: SettingsChange) => Promise<void>;
}

export function createOptions({
  core,
  applySettings: apply,
  onSettingsChange: listen,
}: OptionsPorts): Options {
  let state: OptionsState = { type: "loading" };
  const listeners = new Set<() => void>();

  function show(next: OptionsState) {
    state = next;
    for (const onChange of listeners) onChange();
  }

  async function follow(settings: Settings) {
    const startsWithWindows = await apply(settings);
    show({ type: "ready", settings, startsWithWindows, failed: null });
  }

  async function change(change: SettingsChange) {
    try {
      await follow(await core.changeSettings(change));
    } catch {
      if (state.type === "ready") show({ ...state, failed: change });
    }
  }

  return {
    state: () => state,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    async start() {
      try {
        await listen((wanted) => void change(wanted));
        await follow(await core.settings());
      } catch {
        show({ type: "unreadable" });
      }
    },
    change,
  };
}
