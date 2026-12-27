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

/**
 * Whether to tell the user now that no model of the Limpeza is left, at most
 * once a day. A yes counts as told.
 */
export async function takeCleanupNotice({
  storage,
  clock,
}: Pick<Ports, "storage" | "clock">): Promise<boolean> {
  const notice = dispensableDocument(storage, CLEANUP_NOTICE);
  const { shownAt } = await notice.read();
  if (!hasPassed(DAY_MS, shownAt, clock)) return false;
  await notice.write({ shownAt: clock.now() });
  return true;
}
