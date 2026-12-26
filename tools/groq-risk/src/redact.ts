/**
 * Every error text passes through here before it is shown. Node itself quotes
 * the `Authorization` value when it is malformed, and Groq names the
 * organization in its rate-limit messages.
 */
export function redact(text: string, apiKey: string): string {
  return text
    .replaceAll(apiKey, "[redacted]")
    .replace(/\b(?:gsk|org)_\w+/g, "[redacted]");
}
