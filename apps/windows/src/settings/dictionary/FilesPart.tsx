import { useSyncExternalStore } from "react";
import { useStrings } from "../../language";
import type { DictionaryFiles, FileOutcome } from "./files";
import { filesStrings } from "./files-strings";

/** Many more would hide the rest of the page. */
const MAX_SHOWN = 20;

/** "Exportar" and "Importar", the end of the section of the Dicionário. */
export function FilesPart(props: {
  files: DictionaryFiles;
  isEmpty: boolean;
  /** A Termo in the form would replace what the import gave it. */
  isEditing: boolean;
}) {
  const { files, isEmpty, isEditing } = props;
  const t = useStrings(filesStrings);
  const { outcome, busy } = useSyncExternalStore(
    files.subscribe,
    files.state,
    files.state,
  );
  return (
    <>
      <h3>{t.title}</h3>
      <p className="muted">{t.intro}</p>
      <div className="row">
        <button
          type="button"
          disabled={busy || isEmpty}
          onClick={() => void files.exportFile()}
        >
          {t.export}
        </button>
        <button
          type="button"
          disabled={busy || isEditing}
          onClick={() => void files.importFile()}
        >
          {t.import}
        </button>
      </div>
      {isEditing && <small className="muted">{t.finishEdit}</small>}
      <div role="status">{outcome && <Outcome outcome={outcome} />}</div>
    </>
  );
}

function Outcome({ outcome }: { outcome: FileOutcome }) {
  const t = useStrings(filesStrings);
  if (outcome.type === "exported") return <p className="good">{t.exported}</p>;
  if (outcome.type !== "imported")
    return <p className="warning">{t.failures[outcome.type]}</p>;
  const { added, joined, unchanged, refused } = outcome;
  const hidden = refused.length - MAX_SHOWN;
  return (
    <>
      <p className="good">
        {[
          t.added(added),
          joined > 0 && t.joined(joined),
          unchanged > 0 && t.unchanged(unchanged),
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
      {refused.length > 0 && (
        <>
          <p className="warning">{t.refused(refused.length)}</p>
          <ul className="refused">
            {refused.slice(0, MAX_SHOWN).map((each, index) => (
              // `dev-check` hides what has the class `dictated`.
              <li key={index} className="dictated">
                {t.refusal(each)}
              </li>
            ))}
            {hidden > 0 && <li>{t.more(hidden)}</li>}
          </ul>
        </>
      )}
    </>
  );
}
