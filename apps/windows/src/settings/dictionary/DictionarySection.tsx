import type { Term } from "@openmic/core";
import { type SubmitEvent, use, useRef, useSyncExternalStore } from "react";
import { LanguageContext, useStrings } from "../../language";
import type { DictionaryFiles } from "./files";
import { FilesPart } from "./FilesPart";
import { dictionaryStrings } from "./strings";
import type { TermList } from "./term-list";

export function DictionarySection({
  termList,
  dictionaryFiles,
}: {
  termList: TermList;
  dictionaryFiles: DictionaryFiles;
}) {
  const t = useStrings(dictionaryStrings);
  const spellingField = useRef<HTMLInputElement>(null);
  const { terms, draft, editing, problem, busy } = useSyncExternalStore(
    termList.subscribe,
    termList.state,
    termList.state,
  );

  if (terms === "loading") return null;
  if (terms === "unreadable") {
    return (
      <p className="warning" role="status">
        {t.unreadable}
      </p>
    );
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void termList.save();
  }

  return (
    <>
      <p className="muted">{t.intro}</p>
      <form onSubmit={submit}>
        <h3>{editing === null ? t.newTerm : t.editTerm(editing)}</h3>
        <label htmlFor="term-spelling">{t.spelling}</label>
        <div className="row">
          <input
            ref={spellingField}
            id="term-spelling"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={draft.spelling}
            onChange={(event) => {
              termList.write({ spelling: event.target.value });
            }}
          />
        </div>
        <label htmlFor="term-heard-forms">{t.heardForms}</label>
        <div className="row">
          <textarea
            id="term-heard-forms"
            aria-describedby="term-heard-forms-hint"
            rows={3}
            autoComplete="off"
            spellCheck={false}
            value={draft.heardForms}
            onChange={(event) => {
              termList.write({ heardForms: event.target.value });
            }}
          />
        </div>
        <small id="term-heard-forms-hint" className="muted">
          {t.heardFormsHint}
        </small>
        <div className="row">
          <button type="submit" disabled={busy}>
            {editing === null ? t.add : t.save}
          </button>
          {editing !== null && (
            <button type="button" onClick={termList.cancelEdit}>
              {t.cancel}
            </button>
          )}
        </div>
      </form>
      <div role="status">
        {problem && (
          <p className="warning">
            {problem === "failed" ? t.failed : t.refusal(problem)}
          </p>
        )}
      </div>
      <h3>{t.allTerms}</h3>
      <Terms
        terms={terms}
        busy={busy}
        onEdit={(spelling) => {
          termList.edit(spelling);
          // The form may be far above the list.
          spellingField.current?.focus();
        }}
        onRemove={(spelling) => void termList.remove(spelling)}
      />
      <FilesPart
        files={dictionaryFiles}
        isEmpty={terms.length === 0}
        isEditing={editing !== null}
      />
    </>
  );
}

function Terms(props: {
  terms: readonly Term[];
  busy: boolean;
  onEdit: (spelling: string) => void;
  onRemove: (spelling: string) => void;
}) {
  const t = useStrings(dictionaryStrings);
  const language = use(LanguageContext);
  if (props.terms.length === 0) return <p className="muted">{t.empty}</p>;
  const sorted = props.terms.toSorted((one, other) =>
    one.spelling.localeCompare(other.spelling, language),
  );
  return (
    <ul className="terms">
      {sorted.map(({ spelling, heardForms }) => (
        <li key={spelling}>
          <div>
            {/* `dev-check` hides what has the class `dictated`. */}
            <strong className="dictated">{spelling}</strong>
            {heardForms.length > 0 && (
              <small className="muted dictated">
                {t.heardFormsOf(heardForms.join(", "))}
              </small>
            )}
          </div>
          <button
            type="button"
            aria-label={t.editOne(spelling)}
            onClick={() => {
              props.onEdit(spelling);
            }}
          >
            {t.edit}
          </button>
          <button
            type="button"
            aria-label={t.removeOne(spelling)}
            disabled={props.busy}
            onClick={() => {
              props.onRemove(spelling);
            }}
          >
            {t.remove}
          </button>
        </li>
      ))}
    </ul>
  );
}
