import {
  readDocument,
  writeDocument,
  type DocumentDefinition,
} from "./documents";
import { isJsonObject, type JsonValue } from "./json";
import type { StoragePort } from "./ports";

// Types and not interfaces, which would not be a `JsonValue`.

/** What the user chose. */
export type Settings = {
  /** Short sounds when a recording begins and ends. */
  sounds: boolean;
  windows: WindowsSettings;
};

/** The options that only the Windows app has. */
export type WindowsSettings = {
  /** Whether the FAB is always on the screen. */
  showFab: boolean;
  /**
   * Null until the user chooses. The app then starts with Windows, except for
   * its development variant.
   */
  startWithWindows: boolean | null;
  /** Null until the user drags the FAB. */
  fabPosition: FabPosition | null;
};

/** The center of the FAB, in the pixels of the whole desktop. */
export type FabPosition = { x: number; y: number };

/** Only what changes. */
export type SettingsChange = {
  sounds?: boolean;
  windows?: Partial<WindowsSettings>;
};

const SETTINGS: DocumentDefinition<Settings> = {
  name: "settings",
  initial: {
    sounds: true,
    windows: { showFab: false, startWithWindows: null, fabPosition: null },
  },
  isValid: (data) =>
    isJsonObject(data) &&
    typeof data.sounds === "boolean" &&
    areWindowsSettings(data.windows),
  migrations: [],
};

function areWindowsSettings(windows: JsonValue | undefined): boolean {
  return (
    isJsonObject(windows) &&
    typeof windows.showFab === "boolean" &&
    (windows.startWithWindows === null ||
      typeof windows.startWithWindows === "boolean") &&
    (windows.fabPosition === null || isPosition(windows.fabPosition))
  );
}

function isPosition(position: JsonValue | undefined): boolean {
  return (
    isJsonObject(position) &&
    Number.isInteger(position.x) &&
    Number.isInteger(position.y)
  );
}

export interface SettingsStore {
  read(): Promise<Settings>;
  /** Gives all the settings, already stored. */
  change(change: SettingsChange): Promise<Settings>;
}

/**
 * Settings that cannot be read are never taken for the initial ones: the next
 * change would write over them.
 */
export function settingsStore(storage: StoragePort): SettingsStore {
  // One change at a time, so that none is lost.
  let last: Promise<unknown> = Promise.resolve();

  async function apply(change: SettingsChange): Promise<Settings> {
    const stored = await readDocument(storage, SETTINGS);
    const settings = {
      ...stored,
      ...change,
      windows: { ...stored.windows, ...change.windows },
    };
    await writeDocument(storage, SETTINGS, settings);
    return settings;
  }

  return {
    read: () => readDocument(storage, SETTINGS),
    change(change) {
      const changing = last.then(() => apply(change));
      last = changing.catch(() => undefined);
      return changing;
    },
  };
}
