import { useStrings } from "../../language";
import type { Attempt, Insertion, Outcome, PasteWith } from "../../native";
import { clockTime } from "../clock-time";
import { insertionStrings } from "./strings";

type Texts = (typeof insertionStrings)["en"];

const pasteOptions: PasteWith[] = ["automatic", "ctrlV", "ctrlShiftV"];

export function InsertionSection(props: {
  insertion: Insertion | null;
  insertOnGesture: boolean;
  onInsertOnGesture: (on: boolean) => void;
  pasteWith: PasteWith;
  onPasteWith: (pasteWith: PasteWith) => void;
  onInsertLater: () => void;
}) {
  const t = useStrings(insertionStrings);
  const { insertion } = props;
  return (
    <section className="insertion">
      <h2>{t.title}</h2>
      {insertion?.status === "done" ? (
        <AttemptResult at={insertion.at} attempt={insertion.attempt} />
      ) : (
        <p>{insertion ? t[insertion.status] : t.none}</p>
      )}
      <p className="muted">{t.help}</p>
      <div className="insertion-controls">
        <label>
          <input
            type="checkbox"
            checked={props.insertOnGesture}
            onChange={(event) => {
              props.onInsertOnGesture(event.target.checked);
            }}
          />{" "}
          {t.insertOnGesture}
        </label>
        <label>
          {t.pasteWith}{" "}
          <select
            value={props.pasteWith}
            onChange={(event) => {
              props.onPasteWith(event.target.value as PasteWith);
            }}
          >
            {pasteOptions.map((option) => (
              <option key={option} value={option}>
                {t.pasteOptions[option]}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={props.onInsertLater}>
          {t.insertLater}
        </button>
      </div>
    </section>
  );
}

function AttemptResult(props: { at: number; attempt: Attempt }) {
  const t = useStrings(insertionStrings);
  const { target, field, shortcut, outcome } = props.attempt;
  return (
    <>
      <p className={`outcome ${outcome.kind}`}>
        {describe(outcome, t)} <time>{clockTime(props.at)}</time>
      </p>
      <dl>
        <dt>{t.app}</dt>
        <dd>
          {target
            ? (target.app ?? `${t.unknownApp} (${target.windowClass})`)
            : t.unknownApp}
        </dd>
        <dt>{t.elevated}</dt>
        <dd>{yesOrNo(target?.elevated ?? null, t)}</dd>
        <dt>{t.password}</dt>
        <dd>
          {field ? yesOrNo(field.content.kind === "password", t) : t.notChecked}
        </dd>
        <dt>{t.field}</dt>
        <dd>
          {field
            ? [field.controlType, field.className].filter(Boolean).join(" · ")
            : t.notChecked}
        </dd>
        <dt>{t.shortcut}</dt>
        <dd>{shortcut ? t.shortcuts[shortcut] : t.noShortcut}</dd>
        <dt>{t.text}</dt>
        <dd>
          <FieldText field={field} />
        </dd>
      </dl>
    </>
  );
}

function FieldText({ field }: Pick<Attempt, "field">) {
  const t = useStrings(insertionStrings);
  if (!field) return t.notChecked;
  const { content } = field;
  if (content.kind === "password") return t.passwordText;
  if (content.kind === "notEditable") return t.noField;
  if (content.text === null) return t.unreadable;
  return content.text === "" ? t.empty : <pre>{content.text}</pre>;
}

function describe(outcome: Outcome, t: Texts): string {
  switch (outcome.kind) {
    case "inserted":
      return t.inserted;
    case "unconfirmed":
      return t.unconfirmed(t.doubts[outcome.because.reason]);
    case "refused": {
      const { reason, message } = outcome.because;
      const why = t.refusals[reason];
      return t.refused(message ? `${why} (${message})` : why);
    }
  }
}

function yesOrNo(value: boolean | null, t: Texts): string {
  if (value === null) return t.unknown;
  return value ? t.yes : t.no;
}
