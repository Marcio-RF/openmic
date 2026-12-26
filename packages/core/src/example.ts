import {
  readDocument,
  writeDocument,
  type DocumentDefinition,
} from "./documents";
import type { Ports } from "./ports";

export interface ExampleInput {
  url: string;
}

export type ExampleResult =
  | { type: "ok"; status: number; runs: number }
  | { type: "timeout" }
  | { type: "network-error" };

const exampleDocument: DocumentDefinition<{
  runs: number;
  lastRunAt: string | null;
}> = {
  name: "example",
  initial: { runs: 0, lastRunAt: null },
  // Version 1 had no `lastRunAt`.
  migrations: [(data) => ({ ...(data as { runs: number }), lastRunAt: null })],
};

export async function runExample(
  { http, storage, clock }: Ports,
  { url }: ExampleInput,
): Promise<ExampleResult> {
  const result = await http.send({ method: "GET", url, timeoutMs: 5000 });
  if (result.type !== "response") return result;

  const runs = (await readDocument(storage, exampleDocument)).runs + 1;
  await writeDocument(storage, exampleDocument, {
    runs,
    lastRunAt: new Date(clock.now()).toISOString(),
  });
  return { type: "ok", status: result.status, runs };
}
