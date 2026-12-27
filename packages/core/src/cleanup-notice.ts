import {
  readDocument,
  writeDocument,
  type DocumentDefinition,
} from "./documents";
import type { Ports } from "./ports";
import { DAY_MS, hasPassed } from "./time";

const CLEANUP_NOTICE: DocumentDefinition<{ shownAt: number | null }> = {
  name: "cleanup-notice",
  initial: { shownAt: null },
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
  const { shownAt } = await readDocument(storage, CLEANUP_NOTICE).catch(
    () => CLEANUP_NOTICE.initial,
  );
  if (!hasPassed(DAY_MS, shownAt, clock)) return false;
  await writeDocument(storage, CLEANUP_NOTICE, { shownAt: clock.now() }).catch(
    () => undefined,
  );
  return true;
}
