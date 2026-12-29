import type * as source from "../src/index";
import type { JsonValue, Ports } from "../src/index";
import type { CoreCase, Observed, Operation } from "./expand-cases.ts";
import {
  FakeClock,
  FakeHttp,
  FakeStorage,
  FakeSystem,
  throughJson,
} from "./fakes";

/** The two exports of the core that a case can reach. */
export type CoreModule = Pick<typeof source, "createCore" | "checkPorts">;

/** Runs a case in full, which has no base and no placeholder. */
export async function runCase(
  { createCore, checkPorts }: CoreModule,
  {
    documents,
    clock,
    systemLanguage,
    http: scheduled,
    call,
    expect: expected,
  }: CoreCase,
): Promise<Observed> {
  /** The core may take the error of a missing port for a failure of the platform. */
  const usedWithout = new Set<keyof CoreCase>();
  const without = (field: keyof CoreCase): Error => {
    usedWithout.add(field);
    return new Error(`The core used a port without \`${field}\` in the case`);
  };

  // Without a clock, nobody sees the time that the responses take.
  const fakeClock = new FakeClock(clock ?? "1970-01-01T00:00:00.000Z");
  const http = new FakeHttp(scheduled ?? [], fakeClock);
  const storage = new FakeStorage(documents ?? {});
  const ports: Ports = {
    http: scheduled ? http : { send: () => Promise.reject(without("http")) },
    storage: documents
      ? storage
      : {
          read: () => Promise.reject(without("documents")),
          write: () => Promise.reject(without("documents")),
        },
    clock:
      clock === undefined
        ? {
            now: () => {
              throw without("clock");
            },
          }
        : fakeClock,
    system:
      systemLanguage === undefined
        ? { language: () => Promise.reject(without("systemLanguage")) }
        : new FakeSystem(systemLanguage),
  };
  // A case is untyped JSON, so the core is called the way Kotlin will call it.
  const operations = {
    ...createCore(ports),
    checkPorts: () => checkPorts(ports),
  } as unknown as Record<Operation, (input: JsonValue) => Promise<JsonValue>>;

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

  if (usedWithout.size > 0) {
    const fields = [...usedWithout].join();
    throw new Error(`The core used ports without ${fields} in the case`);
  }
  if (http.unused > 0) {
    throw new Error(`${String(http.unused)} scheduled HTTP responses not used`);
  }
  if (http.unexpected.length > 0) {
    throw new Error(`No HTTP response scheduled for ${http.unexpected.join()}`);
  }
  return { result, requests: http.requests, documents: storage.written };
}
