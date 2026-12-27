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

/**
 * The code, by status, of a model that is gone. The 400 was only seen for a chat
 * model, not for a transcription one.
 */
const GONE: Partial<Record<number, string>> = {
  400: "model_decommissioned",
  404: "model_not_found",
};

/** Whether Groq took the model of the request offline. */
export function isModelGone(result: HttpResult): boolean {
  if (result.type !== "response") return false;
  const code = GONE[result.status];
  if (code === undefined) return false;
  try {
    const { error } = JSON.parse(result.body) as { error?: { code?: unknown } };
    return error?.code === code;
  } catch {
    return false;
  }
}
