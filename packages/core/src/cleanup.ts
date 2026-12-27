import { GROQ_API } from "./groq";
import type { PromptedModelChoice } from "./models";
import type { HttpPort, HttpResult } from "./ports";

/** What the Limpeza works on. */
export interface RawText {
  text: string;
  /** The Whisper code of the language of the Ditado. Null if unknown. */
  language: string | null;
  /** How long the user spoke. */
  durationMs: number;
}

/** The text after the Limpeza, or null if it failed, for whatever reason. */
export async function cleanUp(
  http: HttpPort,
  { model, prompt, parameters }: PromptedModelChoice,
  { text, language, durationMs }: RawText,
): Promise<string | null> {
  const context = language === null ? "" : `\n\nIdioma do ditado: ${language}.`;
  try {
    return cleanedText(
      await http.send({
        method: "POST",
        url: `${GROQ_API}/chat/completions`,
        timeoutMs: timeLimitMs(durationMs),
        body: {
          type: "json",
          value: {
            ...parameters,
            model,
            messages: [
              { role: "system", content: prompt + context },
              { role: "user", content: `<ditado>${text}</ditado>` },
            ],
          },
        },
      }),
    );
  } catch {
    // The request could not be sent. The user still gets the raw text.
    return null;
  }
}

/** 3 s for up to 30 s of speech, and 1 s more for each 30 s that start. */
function timeLimitMs(durationMs: number): number {
  const extraSpeechMs = Math.max(0, durationMs - 30_000);
  return 3_000 + Math.ceil(extraSpeechMs / 30_000) * 1_000;
}

/** Null if there is none. An error would quote the body, with what was said. */
function cleanedText(result: HttpResult): string | null {
  if (result.type !== "response" || result.status !== 200) return null;
  try {
    const { choices } = JSON.parse(result.body) as {
      choices?: { message?: { content?: unknown }; finish_reason?: unknown }[];
    };
    const choice = choices?.[0];
    const content = choice?.message?.content;
    // With another reason, the end of the text is missing.
    if (choice?.finish_reason !== "stop" || typeof content !== "string") {
      return null;
    }
    return content.replace(/<\/?ditado>/g, "").trim() || null;
  } catch {
    return null;
  }
}
