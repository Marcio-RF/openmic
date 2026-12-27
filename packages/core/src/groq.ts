import type { HttpResult } from "./ports";

/** Fixed in the app: no document may change where the key and the audio go. */
export const GROQ_API = "https://api.groq.com/openai/v1";

/** Null when Groq does not tell. */
export function retryAfterSeconds(
  headers: Record<string, string>,
): number | null {
  const header = headers["retry-after"];
  return header !== undefined && /^\d+(\.\d+)?$/.test(header)
    ? Math.ceil(Number(header))
    : null;
}

/** Whether Groq took the model of the request offline. */
export function isModelNotFound(result: HttpResult): boolean {
  if (result.type !== "response" || result.status !== 404) return false;
  try {
    const { error } = JSON.parse(result.body) as { error?: { code?: unknown } };
    return error?.code === "model_not_found";
  } catch {
    return false;
  }
}
