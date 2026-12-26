import type { JsonValue } from "./json";

/**
 * What the platform gives the core. On Android these calls cross a serialized
 * Kotlin/QuickJS boundary, so everything here is plain JSON data.
 */
export interface Ports {
  http: HttpPort;
  storage: StoragePort;
  clock: ClockPort;
}

export interface HttpPort {
  /**
   * Resolves with an outcome even when there is no response: a timeout or a
   * network failure is a result, not a rejection.
   */
  send(request: HttpRequest): Promise<HttpResult>;
}

export interface HttpRequest {
  method: "GET" | "POST";
  url: string;
  /** Enforced by the adapter, which then answers `{ type: "timeout" }`. */
  timeoutMs: number;
  headers?: Record<string, string>;
  body?: HttpBody;
}

export type HttpBody =
  | { type: "json"; value: JsonValue }
  | { type: "multipart"; parts: MultipartPart[] };

export type MultipartPart =
  | { name: string; value: string }
  /** A reference the adapter resolves and reads. The bytes never enter the core. */
  | { name: string; fileRef: string };

export type HttpResult =
  | {
      type: "response";
      status: number;
      /** Header names are lowercase. */
      headers: Record<string, string>;
      body: string;
    }
  | { type: "timeout" }
  | { type: "network-error" };

export interface StoragePort {
  /** Resolves with `null` when there is no document with that name. */
  read(name: string): Promise<JsonValue>;
  write(name: string, document: JsonValue): Promise<void>;
}

export interface ClockPort {
  /** Milliseconds since the Unix epoch. */
  now(): number;
}
