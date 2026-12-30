import type { Core, HistoryItem } from "@openmic/core";
import type { copyText } from "../../native";

export interface HistoryPorts {
  core: Pick<
    Core,
    | "settings"
    | "changeSettings"
    | "history"
    | "deleteHistoryItem"
    | "clearHistory"
  >;
  copyText: typeof copyText;
}

/** What is only done after the user confirms it. */
export type Question = "turnOff" | "clear";

export type Failure = "turnOn" | "turnOff" | "clear";

/** How the last action on an item ended, if that does not show by itself. */
export type ItemNote = "copied" | "notCopied" | "notDeleted";

export interface HistoryState {
  readonly isOn: boolean | "loading" | "unreadable";
  /** The newest first. */
  readonly items: readonly HistoryItem[] | "loading" | "unreadable";
  readonly question: Question | null;
  /** Of the last action. */
  readonly failure: Failure | null;
  readonly note: { id: number; note: ItemNote } | null;
}

/**
 * The Histórico, as the settings show it: always what the core has stored, also
 * after an action that failed. Nothing here rejects.
 */
export interface History {
  /** The same object until something changes. */
  state: () => HistoryState;
  /** Returns how to stop. */
  subscribe: (onChange: () => void) => () => void;
  /**
   * When the app opens, which deletes the Ditados that are too old, and after
   * each Ditado.
   */
  reload: () => Promise<void>;
  /** Off, it only asks the user. */
  turn: (isOn: boolean) => Promise<void>;
  askToClear: () => void;
  answer: (isConfirmed: boolean) => Promise<void>;
  deleteItem: (id: number) => Promise<void>;
  copy: (item: HistoryItem, text: "text" | "rawText") => Promise<void>;
}

export function createHistory({ core, copyText }: HistoryPorts): History {
  let state: HistoryState = {
    isOn: "loading",
    items: "loading",
    question: null,
    failure: null,
    note: null,
  };
  let lastReload = 0;
  const listeners = new Set<() => void>();

  function change(next: Partial<HistoryState>) {
    state = { ...state, ...next };
    for (const onChange of listeners) onChange();
  }

  async function reload() {
    const reload = ++lastReload;
    const [settings, items] = await Promise.all([
      core.settings().catch(() => null),
      core.history().catch(() => "unreadable" as const),
    ]);
    // A newer one has what changed meanwhile.
    if (reload !== lastReload) return;
    change({ isOn: settings?.history ?? "unreadable", items });
  }

  async function act(
    action: () => Promise<unknown>,
    ifFailed: Partial<HistoryState>,
  ) {
    change({ question: null, failure: null, note: null });
    try {
      await action();
    } catch {
      // The error is not passed on: it could quote what the user said.
      change(ifFailed);
    }
    await reload();
  }

  const turnOn = () =>
    act(() => core.changeSettings({ history: true }), { failure: "turnOn" });
  const turnOff = () =>
    act(() => core.changeSettings({ history: false }), { failure: "turnOff" });
  const clear = () => act(() => core.clearHistory(), { failure: "clear" });

  return {
    state: () => state,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    reload,
    async turn(isOn) {
      if (isOn) await turnOn();
      else change({ question: "turnOff" });
    },
    askToClear() {
      change({ question: "clear" });
    },
    async answer(isConfirmed) {
      const { question } = state;
      change({ question: null });
      if (!isConfirmed || question === null) return;
      await (question === "turnOff" ? turnOff() : clear());
    },
    deleteItem: (id) =>
      act(() => core.deleteHistoryItem(id), {
        note: { id, note: "notDeleted" },
      }),
    async copy(item, text) {
      const { id } = item;
      change({ note: null });
      try {
        await copyText(item[text]);
        change({ note: { id, note: "copied" } });
      } catch {
        change({ note: { id, note: "notCopied" } });
      }
    },
  };
}
