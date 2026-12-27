import { useStrings } from "../../language";
import type { Attempt, Insertion, Outcome } from "../../native";
import { clockTime } from "../clock-time";
import { insertionStrings } from "./strings";

type Texts = (typeof insertionStrings)["en"];

export function InsertionSection({
  insertion,
}: {
  insertion: Insertion | null;
}) {
  const t = useStrings(insertionStrings);
  return (
    <section className="insertion">
      <h2>{t.title}</h2>
      {insertion?.status === "done" ? (
        <AttemptResult at={insertion.at} attempt={insertion.attempt} />
      ) : (
        <p>{insertion ? t[insertion.status] : t.none}</p>
      )}
      <p className="muted">{t.help}</p>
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
        {field?.content.kind === "editable" && (
          <>
            <dt>{t.readable}</dt>
            <dd>{yesOrNo(field.content.readable, t)}</dd>
          </>
        )}
      </dl>
    </>
  );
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
