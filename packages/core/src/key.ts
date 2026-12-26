import type { Ports } from "./ports";

/** Fixed in the app: no document may change where the key and the audio go. */
const GROQ_API = "https://api.groq.com/openai/v1";

export type KeyState =
  | { type: "valid" }
  /** Groq answered that it does not know the key. */
  | { type: "refused" }
  /** No network, or no answer in time. */
  | { type: "no-connection" }
  | { type: "missing" }
  /** Groq answered something that says nothing about the key, such as 429 or 503. */
  | { type: "unverified"; status: number };

/** Asks Groq about the saved key, which only the HTTP adapter reads. */
export async function validateKey({
  http,
}: Pick<Ports, "http">): Promise<KeyState> {
  const result = await http.send({
    method: "GET",
    url: `${GROQ_API}/models`,
    timeoutMs: 10_000,
  });
  switch (result.type) {
    case "timeout":
    case "network-error":
      return { type: "no-connection" };
    case "no-key":
      return { type: "missing" };
    case "response":
      if (result.status === 200) return { type: "valid" };
      if (result.status === 401) return { type: "refused" };
      return { type: "unverified", status: result.status };
  }
}
