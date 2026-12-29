import {
  readDocument,
  writeDocument,
  type DocumentDefinition,
} from "./documents";
import { isJsonObject } from "./json";
import type { HttpResult, Ports } from "./ports";

/** A public file that needs no key. */
const PUBLIC_FILE =
  "https://raw.githubusercontent.com/Marcio-RF/openmic/main/LICENSE";

export interface PortCheck {
  /** How the request ended, without its headers and body. */
  http:
    | { type: "response"; status: number }
    | Exclude<HttpResult, { type: "response" }>;
  /** What was read back after the write. */
  document: PortCheckDocument;
  now: number;
}

// A type and not an interface, so that it counts as a `JsonValue`.
export type PortCheckDocument = {
  /** Goes up by one at each check, also after the app starts again. */
  runs: number;
  lastRunAt: number;
};

const portCheckDocument: DocumentDefinition<PortCheckDocument> = {
  name: "port-check",
  initial: { runs: 0, lastRunAt: 0 },
  isValid: (data) =>
    isJsonObject(data) &&
    typeof data.runs === "number" &&
    typeof data.lastRunAt === "number",
  migrations: [],
};

/**
 * Uses HTTP, storage and the clock, for the diagnostics of a platform. It is
 * not part of `Core`, which only has what the product does.
 */
export async function checkPorts({
  http,
  storage,
  clock,
}: Pick<Ports, "http" | "storage" | "clock">): Promise<PortCheck> {
  const now = clock.now();
  const result = await http.send({
    method: "GET",
    url: PUBLIC_FILE,
    timeoutMs: 10_000,
  });
  const { runs } = await readDocument(storage, portCheckDocument);
  await writeDocument(storage, portCheckDocument, {
    runs: runs + 1,
    lastRunAt: now,
  });
  return {
    http:
      result.type === "response"
        ? { type: "response", status: result.status }
        : result,
    document: await readDocument(storage, portCheckDocument),
    now,
  };
}
