# Cases of the Limpeza check

`text.json` has texts as the transcription gives them, before the Limpeza.
`audio.json` has the script of each audio, which you record yourself: the audio
stays outside the repository, in a file with the `id` of the case, such as
`hesitacao.m4a`.

| Field              | What it is                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `id`               | Lowercase letters, digits and hyphens. For an audio, its file name without the extension |
| `category`         | One of `CATEGORIES` in `src/cases.ts`                                                    |
| `language`         | The language tag of the system during the dictation, such as `pt`                        |
| `critical`         | `true` with a question, a request or a number: there, no change of meaning passes        |
| `watch`            | What the person who judges has to look at, in English                                    |
| `terms`            | Optional: the spellings in the Dicionário during the dictation                           |
| `text` or `script` | The transcribed text, or what to say in the audio. Groq gets the audio, never the script |

## Adding a case from a real error

Every real error of the Limpeza becomes a case. This repository is public, so
the case has the error and nothing of the person:

1. Start from the text **before** the Limpeza, not from the one that went into
   the field.
2. Write a new sentence with the same difficulty: the same hesitation,
   self-correction, kind of number or order of words. Invent the subject.
3. Do not take names, companies, places, addresses, phone numbers, amounts,
   dates or codes from the real text. Use invented ones, such as "Renata" and
   "Kaelith", and other numbers with the same shape.
4. Cut it to the shortest text that still fails. Keep the missing punctuation
   and the misheard words: they may be the cause.
5. Add it to `text.json`. Add it to `audio.json` only if the error depends on
   the sound, and record the new sentence, never the original audio.
6. Run only that case, `--case <id>`, and see it fail as the real one did. If it
   passes, the invented text lost the cause: go back to step 2.
7. In `watch`, say what was wrong, so that whoever judges looks there.

Then fix the prompt or the model and run all the cases, because a prompt that
fixes one can break another.
