import { requiredDocument, type DocumentDefinition } from "./documents";
import { isJsonObject, type JsonValue } from "./json";
import {
  areUserLanguages,
  languagesOfSystem,
  type UserLanguages,
} from "./languages";
import type { Ports } from "./ports";

// Types and not interfaces, which would not be a `JsonValue`.

/** What the user chose. */
export type Settings = {
  /** Short sounds when a recording begins and ends. */
  sounds: boolean;
  /**
   * The Idiomas do usuário: Whisper codes in the order of preference, never
   * empty. The first is the Idioma principal. Until the user declares them, only
   * the language of the system.
   */
  languages: string[];
  /** Whether the Histórico keeps the Ditados. */
  history: boolean;
  windows: WindowsSettings;
  android: AndroidSettings;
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

/** The options that only the Android app has. */
export type AndroidSettings = {
  /**
   * From the top of the keyboard to the bottom of the FAB, in dp: a point of the
   * screen would be wrong with another keyboard. Null until the user drags the
   * FAB.
   */
  fabHeight: number | null;
  /** The user got to the end of the first use, which then no longer opens by itself. */
  firstUseDone: boolean;
};

/** The center of the FAB, in the pixels of the whole desktop. */
export type FabPosition = { x: number; y: number };

/** Only what changes. */
export type SettingsChange = {
  sounds?: boolean;
  /** The whole list. */
  languages?: string[];
  /** Off also deletes all that the Histórico has. */
  history?: boolean;
  windows?: Partial<WindowsSettings>;
  android?: Partial<AndroidSettings>;
};

type StoredSettings = Omit<Settings, "languages"> & {
  /** Null until the user declares them: the system may change its language. */
  languages: UserLanguages | null;
};

/** The change has a value that the settings cannot have. */
export class InvalidSettingsError extends Error {
  override readonly name = "InvalidSettingsError";
}

const SETTINGS: DocumentDefinition<StoredSettings> = {
  name: "settings",
  initial: {
    sounds: true,
    languages: null,
    history: true,
    windows: { showFab: false, startWithWindows: null, fabPosition: null },
    android: { fabHeight: null, firstUseDone: false },
  },
  isValid: (data) =>
    isJsonObject(data) &&
    typeof data.sounds === "boolean" &&
    typeof data.history === "boolean" &&
    (data.languages === null || areUserLanguages(data.languages)) &&
    areWindowsSettings(data.windows) &&
    areAndroidSettings(data.android),
  // After adding one, look for the documents named `settings` that still have the
  // old version, and change them by hand. They pass without that, through the
  // migration, so no test tells. Keep one case from each old version.
  //   grep -rnE '"?version"?: <old>' packages/core/cases packages/core/wire apps/windows/test
  // It finds `general-section.test.tsx` of `apps/windows` too. It does not find
  // the settings without a version: `expect` of the cases, `test/settings.test.ts`
  // here, and `wire/settings.json` of `apps/windows`. Then run the tests of the
  // core and of both apps, and `check:rust`.
  //
  // Never do that in `packages/core/released`, which has what each released
  // version stored: if `test/released.test.ts` fails, the migration is missing or
  // wrong.
  migrations: [
    // There were no Idiomas do usuário.
    (data) =>
      isJsonObject(data) ? { ...(data as object), languages: null } : data,
    // There was no Histórico, which is on until the user turns it off.
    (data) =>
      isJsonObject(data) ? { ...(data as object), history: true } : data,
    // The FAB of Android was always just above the keyboard.
    (data) =>
      isJsonObject(data)
        ? { ...(data as object), android: { fabHeight: null } }
        : data,
    // There was no first use. Who has settings already uses the app.
    (data) =>
      isJsonObject(data) && isJsonObject(data.android)
        ? {
            ...(data as object),
            android: { ...(data.android as object), firstUseDone: true },
          }
        : data,
  ],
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

function areAndroidSettings(android: JsonValue | undefined): boolean {
  return (
    isJsonObject(android) &&
    (android.fabHeight === null ||
      (Number.isInteger(android.fabHeight) &&
        Number(android.fabHeight) >= 0)) &&
    typeof android.firstUseDone === "boolean"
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
  /**
   * The Idiomas do usuário for a Ditado, which goes on without the settings: if
   * they cannot be read, the language of the system. Never rejects.
   */
  languages(): Promise<UserLanguages>;
}

/**
 * Settings that cannot be read are never taken for the initial ones: the next
 * change would write over them.
 */
export function settingsStore({
  storage,
  system,
}: Pick<Ports, "storage" | "system">): SettingsStore {
  const document = requiredDocument(storage, SETTINGS);
  const languagesOf = async (stored: StoredSettings | null) =>
    stored?.languages ??
    // A change that was stored does not fail because of the system.
    languagesOfSystem(await system.language().catch(() => ""));
  const complete = async (stored: StoredSettings): Promise<Settings> => ({
    ...stored,
    languages: await languagesOf(stored),
  });
  return {
    read: async () => complete(await document.read()),
    change: async ({ languages, ...change }) => {
      if (languages !== undefined && !areUserLanguages(languages)) {
        throw new InvalidSettingsError("The languages are not a valid list");
      }
      const settings = await document.change((stored) => {
        const data: StoredSettings = {
          ...stored,
          ...change,
          languages: languages ?? stored.languages,
          windows: { ...stored.windows, ...change.windows },
          android: { ...stored.android, ...change.android },
        };
        // Once stored, it would make all the settings unreadable for good.
        if (!SETTINGS.isValid(data)) {
          throw new InvalidSettingsError("The change has an invalid value");
        }
        return { data, result: data };
      });
      return complete(settings);
    },
    languages: async () => languagesOf(await document.read().catch(() => null)),
  };
}
