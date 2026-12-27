import type { JsonValue } from "./json";

/**
 * What the platform gives the core. On Android these calls cross a serialized
 * Kotlin/QuickJS boundary, so everything here is plain JSON data.
 */
export interface Ports {
  http: HttpPort;
  storage: StoragePort;
  clock: ClockPort;
  system: SystemPort;
}

export interface HttpPort {
  /**
   * Resolves with an outcome even when there is no response: a timeout or a
   * network failure is a result, not a rejection.
   *
   * Rejects with an `HttpError` when the platform could not send the request
   * at all. That says nothing about the key or about the network.
   *
   * The adapter adds the user's key to the requests to Groq, and to no other.
   * It does not follow redirects of those requests, and it drops any
   * `Authorization` header that comes from the core.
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
  | { type: "network-error" }
  /** The request was to Groq and there is no saved key, so it was not sent. */
  | { type: "no-key" };

export type HttpError =
  /** The adapter does not support the request. */
  | "invalidRequest"
  /** The platform failed to read the saved key. */
  | "vault";

/** Rejects when the platform could not read or write the document. */
export interface StoragePort {
  /** Resolves with `null` when there is no document with that name. */
  read(name: string): Promise<JsonValue>;
  write(name: string, document: JsonValue): Promise<void>;
}

export interface ClockPort {
  /** Milliseconds since the Unix epoch. */
  now(): number;
}

export interface SystemPort {
  /** The language tag of the system, such as `pt-BR`. */
  language(): Promise<string>;
}
