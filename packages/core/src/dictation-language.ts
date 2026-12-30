import type { UserLanguages } from "./languages";
import type {
  DictationError,
  Transcript,
  Transcription,
} from "./transcription";

/** A transcription in a language that the user declared. */
export type TranscriptOfUser = Transcript & { language: string };

/**
 * Transcribes a Ditado in one of the Idiomas do usuário. With only one, Groq is
 * told which. With more, it detects the language, and an audio in none of them
 * is transcribed again in the Idioma principal.
 *
 * The second transcription is a request like the first, with its own reserve and
 * time limit. If it fails, the Ditado does too, and the audio is kept: the user
 * never gets a text in a language that they do not speak.
 */
export async function transcribeForUser(
  languages: UserLanguages,
  /** With null, Groq detects the language. */
  transcribeIn: (language: string | null) => Promise<Transcription>,
): Promise<TranscriptOfUser | DictationError> {
  const [main, ...others] = languages;
  if (others.length > 0) {
    const detected = await transcribeIn(null);
    if (detected.type !== "transcribed") return detected;
    const { text, language } = detected;
    if (language !== null && languages.includes(language)) {
      return { ...detected, language };
    }
    // Whisper gives a language to silence too.
    if (text === "") return { ...detected, language: main };
  }
  const transcription = await transcribeIn(main);
  return transcription.type === "transcribed"
    ? { ...transcription, language: main }
    : transcription;
}
