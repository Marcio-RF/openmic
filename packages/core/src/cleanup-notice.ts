import { dispensableDocument, type DocumentDefinition } from "./documents";
import { isJsonObject } from "./json";
import type { Ports } from "./ports";
import { DAY_MS, hasPassed, isTimeOrNull } from "./time";

const CLEANUP_NOTICE: DocumentDefinition<{ shownAt: number | null }> = {
  name: "cleanup-notice",
  initial: { shownAt: null },
  isValid: (data) => isJsonObject(data) && isTimeOrNull(data.shownAt),
  migrations: [],
};

/** The notice that no model of the Limpeza is left. */
export interface CleanupNotice {
  /**
   * Whether to tell the user now, at most once a day. A yes counts as told, also
   * for a Ditado that asks at the same time.
   */
  take(): Promise<boolean>;
}

export function cleanupNotice({
  storage,
  clock,
}: Pick<Ports, "storage" | "clock">): CleanupNotice {
  const document = dispensableDocument(storage, CLEANUP_NOTICE);
  return {
    take: () =>
      document.change(({ shownAt }) =>
        hasPassed(DAY_MS, shownAt, clock)
          ? { data: { shownAt: clock.now() }, result: true }
          : { result: false },
      ),
  };
}
