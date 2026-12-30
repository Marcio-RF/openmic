import {
  type DocumentDefinition,
  oneAtATime,
  readDocument,
  writeDocument,
} from "./documents";
import { isJsonObject, type JsonValue } from "./json";
import type { Ports } from "./ports";
import type { SettingsStore } from "./settings";
import { DAY_MS } from "./time";

const MOST_ITEMS = 50;
const KEPT_MS = 7 * DAY_MS;

// Types and not interfaces, which would not be a `JsonValue`.

/** A Ditado that had a text. */
export type HistoryItem = {
  /** Never the one of another item, not even of one that was deleted. */
  id: number;
  /** Milliseconds since the Unix epoch. */
  at: number;
  /** The final text. */
  text: string;
  /** The text before the Limpeza. */
  rawText: string;
  /** The Whisper code of the language, such as `pt`. Null if unknown. */
  language: string | null;
  /** Whether `text` went through the Limpeza. */
  cleaned: boolean;
};

const HISTORY: DocumentDefinition<{
  /** The newest last. */
  items: HistoryItem[];
}> = {
  name: "history",
  initial: { items: [] },
  isValid: (data) =>
    isJsonObject(data) && Array.isArray(data.items) && data.items.every(isItem),
  migrations: [],
};

function isItem(item: JsonValue): boolean {
  return (
    isJsonObject(item) &&
    typeof item.id === "number" &&
    typeof item.at === "number" &&
    typeof item.text === "string" &&
    typeof item.rawText === "string" &&
    (item.language === null || typeof item.language === "string") &&
    typeof item.cleaned === "boolean"
  );
}

/** What the Histórico takes from a Ditado. */
export type HistoryText = Omit<HistoryItem, "id" | "at">;

export interface HistoryStore {
  /** The newest first. Also deletes what is too old. */
  list(): Promise<HistoryItem[]>;
  /** For each new Ditado, which does not wait for it. */
  deleteExpired(): void;
  deleteItem(id: number): Promise<void>;
  /** Also when what is stored cannot be read. */
  clear(): Promise<void>;
  /**
   * Deletes all, and then `store` keeps in the settings that it is off. If either
   * fails, it rejects and the Histórico is still on.
   */
  turnOff<R>(store: () => Promise<R>): Promise<R>;
  /** Whether a text of now would stay. Never rejects. */
  takesTexts(): Promise<boolean>;
  /**
   * Gives the id at once, and stores in the background: a Ditado neither waits
   * for the Histórico nor fails because of it. Only after `takesTexts`.
   */
  add(text: HistoryText): number;
}

/**
 * An item of when the clock was ahead goes with one that was dictated after it.
 * Until then it stays, because it may be the clock of now that is wrong.
 */
function withoutExpired(items: HistoryItem[], now: number): HistoryItem[] {
  const isExpired = ({ at }: HistoryItem) => now - at > KEPT_MS;
  const newestExpired = items.findLastIndex(isExpired);
  return items.filter(
    (item, index) =>
      !isExpired(item) && (item.at <= now || index > newestExpired),
  );
}

/**
 * One that cannot be read is never taken for an empty one: the next Ditado
 * would write over it. Only the user can delete it.
 */
export function historyStore(
  { storage, clock }: Pick<Ports, "storage" | "clock">,
  settings: Pick<SettingsStore, "read">,
): HistoryStore {
  // Whatever changes the Histórico has its turn, with the read of the settings,
  // so that nothing is added after the user turns it off.
  const inTurn = oneAtATime();
  const read = async () => (await readDocument(storage, HISTORY)).items;
  const write = (items: HistoryItem[]) =>
    writeDocument(storage, HISTORY, { items });
  const isOn = async () => (await settings.read()).history;
  /** Gives what is left. */
  const deleteExpired = () =>
    inTurn(async () => {
      const items = await read();
      const kept = withoutExpired(items, clock.now());
      if (kept.length < items.length) {
        // If it fails, the next time tries again.
        await write(kept).catch(() => undefined);
      }
      return kept;
    });
  let lastId = 0;

  return {
    list: async () => (await deleteExpired()).reverse(),
    deleteItem: (id) =>
      inTurn(async () => {
        const items = await read();
        const kept = items.filter((item) => item.id !== id);
        if (kept.length < items.length) await write(kept);
      }),
    clear: () => inTurn(() => write([])),
    turnOff: (store) =>
      inTurn(async () => {
        // In this order, it is never off with something left.
        await write([]);
        return store();
      }),
    deleteExpired: () => void deleteExpired().catch(() => undefined),
    async takesTexts() {
      try {
        if (!(await isOn())) return false;
        lastId = Math.max(lastId, ...(await read()).map(({ id }) => id));
        return true;
      } catch {
        return false;
      }
    },
    add({ text, rawText, language, cleaned }) {
      const at = clock.now();
      // The clock may give the same time twice, or go back.
      const id = (lastId = Math.max(lastId + 1, at));
      const item = { id, at, text, rawText, language, cleaned };
      void inTurn(async () => {
        if (!(await isOn())) return;
        await write([...(await read()), item].slice(-MOST_ITEMS));
      }).catch(() => undefined);
      return id;
    },
  };
}
