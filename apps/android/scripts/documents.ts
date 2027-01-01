// What `dev-check` stores in the app before it opens the settings, so that the
// sections draw something: two Ditados in the Histórico, two Idiomas do usuário,
// and two Termos, one of them learned.
import storage from "../../../packages/core/wire/storage.json" with { type: "json" };

const HOUR_MS = 3_600_000;

/**
 * Each document by its name. The shape and the versions are those of the core,
 * whose tests keep `storage.json` equal to what it writes. `now` is the time of
 * the device: an item that is a week old would be deleted.
 *
 * The first use is done, so that it only opens again without these documents.
 */
export function inventedDocuments(now: number) {
  const { settings, history, dictionary } = storage.written;
  const { data } = settings;
  return {
    settings: {
      ...settings,
      data: { ...data, android: { ...data.android, firstUseDone: true } },
    },
    history: {
      ...history,
      data: {
        // The newest last.
        items: history.data.items.flatMap((item) => [
          { ...item, id: now - HOUR_MS, at: now - HOUR_MS },
          {
            ...item,
            id: now,
            at: now,
            text: "The garden needs water.",
            rawText: "the garden needs water",
            language: "en",
            cleaned: true,
          },
        ]),
      },
    },
    dictionary: {
      ...dictionary,
      data: {
        terms: dictionary.data.terms.flatMap((term) => [
          term,
          {
            ...term,
            spelling: "Vortana",
            heardForms: ["vortena"],
            origin: "learned",
          },
        ]),
      },
    },
  };
}

/**
 * What the settings should show of the documents and do not. Without this, a
 * section that did not read its document would pass as one that drew it.
 */
export function notShown(
  page: string[],
  { settings, history, dictionary }: ReturnType<typeof inventedDocuments>,
): string[] {
  // The app is in one of these. The summary of the section has all the names.
  const languages = ["en", "pt"].map((locale) =>
    settings.data.languages
      .map((code) => languageName(code, locale))
      .join(", "),
  );
  return [
    ...(languages.some((names) => page.includes(names)) ? [] : languages),
    ...[
      ...history.data.items.map(({ text }) => text),
      ...dictionary.data.terms.map(({ spelling }) => spelling),
    ].filter((text) => !page.includes(text)),
  ];
}

/** With a capital, as `languageName` of `Languages.kt` gives it. */
function languageName(code: string, locale: string): string {
  const name =
    new Intl.DisplayNames(locale, { type: "language" }).of(code) ?? code;
  return name.charAt(0).toUpperCase() + name.slice(1);
}
