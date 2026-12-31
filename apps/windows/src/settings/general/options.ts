import type { Core, Settings, SettingsChange } from "@openmic/core";
import type { applySettings, onSettingsChange } from "../../native";
import { createStore, type Watched } from "../store";

export interface OptionsPorts {
  /** Keeps the settings. */
  core: Pick<Core, "settings" | "changeSettings">;
  /** Follows them. */
  applySettings: typeof applySettings;
  onSettingsChange: typeof onSettingsChange;
}

/** Without the Histórico, which `isHistoryOn` reads each time. */
export type FollowedSettings = Omit<Settings, "history">;

export type OptionsState =
  | { type: "loading" }
  /** The app goes on without them, and they cannot be changed. */
  | { type: "unreadable" }
  | {
      type: "ready";
      settings: FollowedSettings;
      /** What Windows has, which may not be what the user chose. */
      startsWithWindows: boolean;
      /** The last change, if it did not work. Each section tells of its own. */
      failed: SettingsChange | null;
    };

type ChangeFrom = (settings: FollowedSettings) => SettingsChange;

/**
 * The only one that reads and changes the settings: the options of the user, from
 * any window, the tray or the FAB.
 */
export interface Options extends Watched<OptionsState> {
  /** Once, when the app opens: it then follows the options. Never rejects. */
  start: () => Promise<void>;
  /**
   * One at a time, in the order they come. A change that is made from what the
   * settings have must be a function, which gets them with all the changes before
   * it: those on the screen may be older. Never rejects.
   */
  change: (change: SettingsChange | ChangeFrom) => Promise<void>;
  /** As it is stored now. Rejects when the settings cannot be read. */
  isHistoryOn: () => Promise<boolean>;
  /**
   * Off also deletes all that the Histórico has. The app has nothing to follow in
   * it, so it waits for no other change and is not in the `state`. Rejects if it
   * was not stored: the Histórico tells of that, and no other section.
   */
  turnHistory: (isOn: boolean) => Promise<void>;
}

export function createOptions({
  core,
  applySettings: apply,
  onSettingsChange: listen,
}: OptionsPorts): Options {
  const { state, subscribe, show } = createStore<OptionsState>({
    type: "loading",
  });

  async function follow(settings: Settings) {
    const startsWithWindows = await apply(settings);
    show({ type: "ready", settings, startsWithWindows, failed: null });
  }

  async function store(change: SettingsChange) {
    try {
      await follow(await core.changeSettings(change));
    } catch {
      const current = state();
      if (current.type === "ready") show({ ...current, failed: change });
    }
  }

  let last = Promise.resolve();
  /** Runs it when those before it ended. It must never reject. */
  const inTurn = (task: () => Promise<void>) => (last = last.then(task));

  const change: Options["change"] = (change) =>
    inTurn(async () => {
      const current = state();
      if (typeof change !== "function") await store(change);
      // Without the settings, there is nothing to make a change from.
      else if (current.type === "ready") await store(change(current.settings));
    });

  return {
    state,
    subscribe,
    start: () =>
      inTurn(async () => {
        try {
          await listen((wanted) => void change(wanted));
          await follow(await core.settings());
        } catch {
          show({ type: "unreadable" });
        }
      }),
    change,
    isHistoryOn: async () => (await core.settings()).history,
    async turnHistory(isOn) {
      await core.changeSettings({ history: isOn });
    },
  };
}
