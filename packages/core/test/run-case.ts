import type { Core, HttpRequest, JsonValue, Ports } from "../src/index";
import {
  FakeClock,
  FakeHttp,
  FakeStorage,
  FakeSystem,
  throughJson,
  type ScheduledHttpResult,
} from "./fakes";

/** The format of the files in `cases/`. Every field is required. */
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
  const http = new FakeHttp(scheduled);
  const storage = new FakeStorage(documents);
  const core = createCore({
    http,
    storage,
    clock: new FakeClock(clock),
    system: new FakeSystem(systemLanguage),
  });
  // A case is untyped JSON, so the core is called the way Kotlin will call it.
  const operations = core as unknown as Record<
    keyof Core,
    (input: JsonValue) => Promise<JsonValue>
  >;

  let result: Observed["result"];
  try {
    result = {
      value: throughJson(await operations[call.operation](call.input)),
    };
  } catch (error) {
    // An error the case does not expect fails with its own message and stack.
    if (!("error" in expected.result)) throw error;
    result = { error: (error as Error).name };
  }

  if (http.unused > 0) {
    throw new Error(`${String(http.unused)} scheduled HTTP responses not used`);
  }
  return { result, requests: http.requests, documents: storage.written };
}
