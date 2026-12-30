import type { HistoryItem } from "@openmic/core";
import { use, useSyncExternalStore } from "react";
import { type Language, LanguageContext, useStrings } from "../../language";
import { Switch } from "../Switch";
import type { History, HistoryState, ItemNote } from "./history";
import { historyStrings } from "./strings";

export function HistorySection({ history }: { history: History }) {
  const t = useStrings(historyStrings);
  const state = useSyncExternalStore(
    history.subscribe,
    history.state,
    history.state,
  );
  const { isOn, items, question, failure, note } = state;
  return (
    <>
      {typeof isOn === "boolean" && (
        <Switch
          label={t.keep}
          hint={t.keepHint}
          isOn={isOn}
          onChange={(isOn) => void history.turn(isOn)}
        />
      )}
      {question && (
        <div className="notice" role="group" aria-labelledby="history-question">
          <p id="history-question">{t.questions[question].text}</p>
          <div className="row">
            <button type="button" onClick={() => void history.answer(true)}>
              {t.questions[question].confirm}
            </button>
            {/* It takes the focus, so that a screen reader reads the question. */}
            <button
              type="button"
              autoFocus
              onClick={() => void history.answer(false)}
            >
              {t.cancel}
            </button>
          </div>
        </div>
      )}
      <div role="status">
        {failure && <p className="warning">{t.failures[failure]}</p>}
        {isOn === "unreadable" && (
          <p className="warning">{t.settingsUnreadable}</p>
        )}
        {items === "unreadable" && <p className="warning">{t.unreadable}</p>}
        <Empty state={state} />
      </div>
      {typeof items === "object" && items.length > 0 && (
        <ul className="history">
          {items.map((item) => (
            <Item
              key={item.id}
              item={item}
              note={note?.id === item.id ? note.note : null}
              history={history}
            />
          ))}
        </ul>
      )}
      {items !== "loading" && items.length > 0 && (
        <button type="button" onClick={history.askToClear}>
          {t.clear}
        </button>
      )}
    </>
  );
}

/** Only says that nothing is there once that is known. */
function Empty({ state: { isOn, items } }: { state: HistoryState }) {
  const t = useStrings(historyStrings);
  if (typeof items === "string" || items.length > 0) return null;
  return <p className="muted">{isOn === false ? t.off : t.empty}</p>;
}

function Item({
  item,
  note,
  history,
}: {
  item: HistoryItem;
  note: ItemNote | null;
  history: History;
}) {
  const t = useStrings(historyStrings);
  const language = use(LanguageContext);
  const textId = `history-${String(item.id)}`;
  // `dev-check` hides what has the class `dictated`.
  return (
    <li>
      <p id={textId} className="dictated">
        {item.text}
      </p>
      <small className="muted">{detailsOf(item, language, t)}</small>
      <details>
        <summary>{t.rawText}</summary>
        <p className="dictated">{item.rawText}</p>
        <button
          type="button"
          aria-describedby={textId}
          onClick={() => void history.copy(item, "rawText")}
        >
          {t.copyRaw}
        </button>
      </details>
      <div className="row">
        <button
          type="button"
          aria-describedby={textId}
          onClick={() => void history.copy(item, "text")}
        >
          {t.copy}
        </button>
        <button
          type="button"
          aria-describedby={textId}
          onClick={() => void history.deleteItem(item.id)}
        >
          {t.delete}
        </button>
        <span role="status" className={note === "copied" ? "good" : "warning"}>
          {note && t.notes[note]}
        </span>
      </div>
    </li>
  );
}

function detailsOf(
  { at, language, cleaned }: HistoryItem,
  interfaceLanguage: Language,
  { withoutCleanup }: { withoutCleanup: string },
): string {
  const date = new Date(at).toLocaleString(interfaceLanguage, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return [
    date,
    language && languageName(language, interfaceLanguage),
    !cleaned && withoutCleanup,
  ]
    .filter(Boolean)
    .join(" · ");
}

function languageName(code: string, interfaceLanguage: Language): string {
  const names = new Intl.DisplayNames(interfaceLanguage, { type: "language" });
  return names.of(code) ?? code;
}
