import type { Core, DictionaryImport } from "@openmic/core";
import type { openDictionaryFile, saveDictionaryFile } from "../../native";
import type { TermList } from "./term-list";

export interface DictionaryFilesPorts {
  core: Pick<Core, "exportDictionary" | "importDictionary">;
  saveFile: typeof saveDictionaryFile;
  openFile: typeof openDictionaryFile;
  /** It has to show what an import brought. */
  termList: Pick<TermList, "reload">;
}

/** How the last export or import ended. */
export type FileOutcome =
  | { type: "exported" }
  | { type: "not-exported" }
  | Omit<Extract<DictionaryImport, { type: "imported" }>, "terms">
  | Exclude<DictionaryImport, { type: "imported" }>
  /** Windows did not give the file. */
  | { type: "not-opened" }
  /** It is far larger than any Dicionário. */
  | { type: "too-large" }
  /** The Dicionário could not be read or stored. */
  | { type: "not-imported" };

export interface DictionaryFilesState {
  /** Null too when the user chose no file. */
  readonly outcome: FileOutcome | null;
  /** While it is true, a dialog may be open, and the two below do nothing. */
  readonly busy: boolean;
}

/** The export and the import of the Dicionário, as the settings show them. */
export interface DictionaryFiles {
  /** The same object until something changes. */
  state: () => DictionaryFilesState;
  /** Returns how to stop. */
  subscribe: (onChange: () => void) => () => void;
  /** Never rejects. */
  exportFile: () => Promise<void>;
  /** Never rejects. */
  importFile: () => Promise<void>;
}

export function createDictionaryFiles({
  core,
  saveFile,
  openFile,
  termList,
}: DictionaryFilesPorts): DictionaryFiles {
  let state: DictionaryFilesState = { outcome: null, busy: false };
  const listeners = new Set<() => void>();

  function change(next: DictionaryFilesState) {
    state = next;
    for (const onChange of listeners) onChange();
  }

  /** The errors are not passed on: they could quote a Termo. */
  async function alone(
    action: () => Promise<FileOutcome | null>,
    ifFailed: FileOutcome,
  ) {
    if (state.busy) return;
    change({ outcome: null, busy: true });
    const outcome = await action().catch(() => ifFailed);
    change({ outcome, busy: false });
  }

  async function read(): Promise<FileOutcome | null> {
    const file = await openFile().catch(() => null);
    if (file === null) return { type: "not-opened" };
    switch (file.kind) {
      case "cancelled":
        return null;
      case "notJson":
        return { type: "invalid" };
      case "tooLarge":
        return { type: "too-large" };
      case "opened": {
        const imported = await core.importDictionary(file.content);
        if (imported.type !== "imported") return imported;
        await termList.reload();
        const { type, added, joined, unchanged, refused } = imported;
        return { type, added, joined, unchanged, refused };
      }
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
    exportFile: () =>
      alone(
        async () =>
          (await saveFile(await core.exportDictionary()))
            ? { type: "exported" }
            : null,
        { type: "not-exported" },
      ),
    importFile: () => alone(read, { type: "not-imported" }),
  };
}
