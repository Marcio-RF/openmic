import type {
  ClockPort,
  HttpError,
  HttpPort,
  HttpRequest,
  HttpResult,
  JsonValue,
  StoragePort,
  SystemPort,
} from "../src/index";

/** Copies through JSON, as the Kotlin/QuickJS boundary does. */
export function throughJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** A scheduled response body may be any JSON value; the core receives it as text. */
export type ScheduledHttpResult = {
  /** How far the clock moves until the result. Without it, not at all. */
  tookMs?: number;
} & (
  | Exclude<HttpResult, { type: "response" }>
  | (Omit<Extract<HttpResult, { type: "response" }>, "body"> & {
      body: JsonValue;
    })
  /** The port rejects, because the request could not be sent. */
  | { type: "not-sent"; error: HttpError }
);

/** Answers requests with the scheduled results, in order, and records them. */
export class FakeHttp implements HttpPort {
  readonly requests: HttpRequest[] = [];
  /** The core may take the rejection for a failure of the platform. */
  readonly unexpected: string[] = [];
  readonly #scheduled: ScheduledHttpResult[];

  readonly #clock: FakeClock;

  constructor(scheduled: ScheduledHttpResult[], clock: FakeClock) {
    this.#clock = clock;
    this.#scheduled = [...scheduled];
  }

  get unused(): number {
    return this.#scheduled.length;
  }

  send(request: HttpRequest): Promise<HttpResult> {
    this.requests.push(throughJson(request));
    const scheduled = this.#scheduled.shift();
    if (scheduled === undefined) {
      this.unexpected.push(request.url);
      return Promise.reject(
        new Error(`No HTTP response scheduled for ${request.url}`),
      );
    }
    const { tookMs = 0, ...next } = scheduled;
    this.#clock.advance(tookMs);
    if (next.type === "not-sent") {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- The Windows adapter rejects with a string.
      return Promise.reject(next.error);
    }
    if (next.type !== "response") return Promise.resolve(next);
    const body =
      typeof next.body === "string" ? next.body : JSON.stringify(next.body);
    return Promise.resolve({ ...next, body });
  }
}

/** Starts with the given documents and records the ones written, by name. */
export class FakeStorage implements StoragePort {
  readonly written: Record<string, JsonValue> = {};
  readonly #documents: Map<string, JsonValue>;

  constructor(documents: Record<string, JsonValue>) {
    this.#documents = new Map(Object.entries(throughJson(documents)));
  }

  read(name: string): Promise<JsonValue> {
    return Promise.resolve(throughJson(this.#documents.get(name) ?? null));
  }

  write(name: string, document: JsonValue): Promise<void> {
    const copy = throughJson(document);
    this.#documents.set(name, copy);
    this.written[name] = copy;
    return Promise.resolve();
  }
}

export class FakeClock implements ClockPort {
  #now: number;

  constructor(iso: string) {
    this.#now = Date.parse(iso);
    if (Number.isNaN(this.#now)) throw new Error(`Invalid clock: ${iso}`);
  }

  now(): number {
    return this.#now;
  }

  advance(ms: number): void {
    this.#now += ms;
  }
}

export class FakeSystem implements SystemPort {
  readonly #language: string;

  constructor(language: string) {
    this.#language = language;
  }

  language(): Promise<string> {
    return Promise.resolve(this.#language);
  }
}
