import type { Core, HttpRequest, JsonValue, Ports } from "../src/index";
import { EMBEDDED_FINGERPRINT } from "../src/models";
import models from "../../../models.v1.json";
import {
  FakeClock,
  FakeHttp,
  FakeStorage,
  FakeSystem,
  throughJson,
  type ScheduledHttpResult,
} from "./fakes";

/**
 * The format of the files in `cases/`. Every field is required, except `tookMs`.
 *
 * `{{cleanup.default.prompt}}` and `{{cleanup.reserve.prompt}}` stand for those
 * prompts of `models.v1.json`, and `{{embedded.fingerprint}}` for what tells the
 * copy in the app from another, so that a change to the file does not change the
 * cases. In a request of the Limpeza, `{{maxTokens}}` stands for the limit of
 * the answer, by the words of its `<ditado>`, and `{{maxTokensWithReasoning}}`
 * for that of a model that reasons. `dictation-transcribed.json` and
 * `cleanup-reserve-model-not-found.json` have the real numbers.
 */
export interface CoreCase {
  description: string;
  documents: Record<string, JsonValue>;
  clock: string;
  /** The language tag of the system, such as `pt-BR`. */
  systemLanguage: string;
  http: ScheduledHttpResult[];
  call: { operation: keyof Core; input: JsonValue };
  expect: Observed;
}

/** Reads a JSON file of the tests, with the values in their places. */
export function parseWithModels(json: string): unknown {
  return JSON.parse(json, (key, value: unknown) =>
    key === "value"
      ? withMaxTokens(value)
      : typeof value === "string"
        ? value
            .replace(
              /\{\{cleanup\.(default|reserve)\.prompt\}\}/,
              (_, role: "default" | "reserve") => models.cleanup[role].prompt,
            )
            .replace("{{embedded.fingerprint}}", EMBEDDED_FINGERPRINT)
        : value,
  );
}

/** The body of a Limpeza, with the number in its place. */
function withMaxTokens(value: unknown): unknown {
  const body = value as {
    max_completion_tokens?: unknown;
    messages: [unknown, { content: string }];
  } | null;
  const margin = { "{{maxTokens}}": 64, "{{maxTokensWithReasoning}}": 576 }[
    String(body?.max_completion_tokens)
  ];
  if (!body || margin === undefined) return value;
  const words = body.messages[1].content.split(" ").length;
  return { ...body, max_completion_tokens: words * 3 + margin };
}

export interface Observed {
  /** What the call returned, or the name of the error it threw. */
  result: { value: JsonValue } | { error: string };
  requests: HttpRequest[];
  /** Only the documents the call wrote, in their final state. */
  documents: Record<string, JsonValue>;
}

export async function runCase(
  createCore: (ports: Ports) => Core,
  {
    documents,
    clock,
    systemLanguage,
    http: scheduled,
    call,
    expect: expected,
  }: CoreCase,
): Promise<Observed> {
  const fakeClock = new FakeClock(clock);
  const http = new FakeHttp(scheduled, fakeClock);
  const storage = new FakeStorage(documents);
  const core = createCore({
    http,
    storage,
    clock: fakeClock,
    system: new FakeSystem(systemLanguage),
  });
  // A case is untyped JSON, so the core is called the way Kotlin will call it.
  const operations = core as unknown as Record<
    keyof Core,
    (input: JsonValue) => Promise<JsonValue>
  >;

  let result: Observed["result"];
  try {
    // An operation that gives nothing back gives null across the boundary.
    const value = (await operations[call.operation](call.input)) as
      JsonValue | undefined;
    result = { value: throughJson(value ?? null) };
  } catch (error) {
    // An error the case does not expect fails with its own message and stack.
    if (!("error" in expected.result)) throw error;
    result = { error: (error as Error).name };
  }

  // What the core does in the background is also observed. The fake ports only
  // need microtasks, which are all over by the next task.
  await new Promise((resolve) => setTimeout(resolve));

  if (http.unused > 0) {
    throw new Error(`${String(http.unused)} scheduled HTTP responses not used`);
  }
  if (http.unexpected.length > 0) {
    throw new Error(`No HTTP response scheduled for ${http.unexpected.join()}`);
  }
  return { result, requests: http.requests, documents: storage.written };
}
