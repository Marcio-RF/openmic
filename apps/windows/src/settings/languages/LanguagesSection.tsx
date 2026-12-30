import { type SubmitEvent, use, useSyncExternalStore } from "react";
import { LanguageContext, useStrings } from "../../language";
import type { Options } from "../general/options";
import {
  isVerified,
  type LanguageActions,
  languageActions,
  languageName,
  languagesToAdd,
} from "./list";
import { languagesStrings } from "./strings";

/** The Idiomas do usuário. */
export function LanguagesSection({ options }: { options: Options }) {
  const t = useStrings(languagesStrings);
  const state = useSyncExternalStore(
    options.subscribe,
    options.state,
    options.state,
  );
  const hasFailed =
    state.type === "ready" && state.failed?.languages !== undefined;
  return (
    <>
      {state.type === "ready" && (
        <UserLanguages
          languages={state.settings.languages}
          actions={languageActions(options)}
        />
      )}
      <div role="status">
        {state.type === "unreadable" && (
          <p className="warning">{t.unreadable}</p>
        )}
        {hasFailed && <p className="warning">{t.failed}</p>}
      </div>
    </>
  );
}

function UserLanguages({
  languages,
  actions,
}: {
  languages: string[];
  actions: LanguageActions;
}) {
  const t = useStrings(languagesStrings);
  const shownIn = use(LanguageContext);
  const isOnly = languages.length === 1;

  function add(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const language = new FormData(event.currentTarget).get("language");
    if (typeof language === "string") void actions.add(language);
  }

  return (
    <>
      <p>{t.hint}</p>
      <ol className="languages">
        {languages.map((language, index) => {
          const name = languageName(language, shownIn);
          return (
            <li key={language}>
              <span>
                {name}{" "}
                {index === 0 && <small className="badge good">{t.main}</small>}{" "}
                {!isVerified(language) && (
                  <small className="badge muted">{t.notVerified}</small>
                )}
              </span>
              <span className="row">
                <button
                  type="button"
                  aria-label={`${t.moveUp}: ${name}`}
                  disabled={index === 0}
                  onClick={() => void actions.moveUp(language)}
                >
                  {t.moveUp}
                </button>
                <button
                  type="button"
                  aria-label={`${t.remove}: ${name}`}
                  disabled={isOnly}
                  onClick={() => void actions.remove(language)}
                >
                  {t.remove}
                </button>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="muted">{isOnly ? t.one : t.many}</p>
      <form onSubmit={add}>
        <label htmlFor="language-to-add">{t.toAdd}</label>
        <div className="row">
          <select id="language-to-add" name="language" required defaultValue="">
            <option value="">{t.choose}</option>
            {languagesToAdd(languages, shownIn).map(({ language, name }) => (
              <option key={language} value={language}>
                {isVerified(language) ? name : `${name} (${t.notVerified})`}
              </option>
            ))}
          </select>
          <button type="submit">{t.add}</button>
        </div>
      </form>
      <p className="muted">{t.notVerifiedHint}</p>
    </>
  );
}
