import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { GesturesSection } from "../src/diagnostics/GesturesSection.tsx";
import { InsertionSection } from "../src/diagnostics/insertion/InsertionSection.tsx";
import { type Language, LanguageContext } from "../src/language.tsx";
import type {
  Attempt,
  Gesture,
  Outcome,
  Snapshot,
  WidgetState,
} from "../src/native.ts";
import { GroqKeySection } from "../src/settings/groq-key/GroqKeySection.tsx";
import { createGroqKey } from "../src/settings/groq-key/key.ts";
import { emptyView } from "../src/widget/view.ts";
import { WidgetView } from "../src/widget/WidgetView.tsx";
import {
  attempts,
  contents,
  doubts,
  gestures,
  hookStatuses,
  insertions,
  keyErrors,
  modifiers,
  notices,
  outcomes,
  problems,
  refusals,
  savedKeys,
  shortcuts,
  snapshots,
  waysToCancel,
  waysToFinish,
  widgetStates,
} from "./wire.ts";

const nothing = () => undefined;

function diagnostics(changes: Partial<Snapshot>) {
  const snapshot = { ...snapshots.atStart, ...changes };
  return (
    <>
      <InsertionSection insertion={snapshot.insertion} />
      <GesturesSection snapshot={snapshot} onClear={nothing} />
    </>
  );
}

const withGesture = (gesture: Gesture) =>
  diagnostics({ gestures: [{ id: 1, at: 0, gesture }] });

const withAttempt = (attempt: Partial<Attempt>) =>
  diagnostics({
    insertion: {
      status: "done",
      at: 0,
      attempt: { ...attempts.inserted, ...attempt },
    },
  });

const widget = (state: WidgetState) => (
  <WidgetView
    view={{ ...emptyView, state }}
    onCancel={nothing}
    onFinish={nothing}
    onAct={nothing}
    onDiscard={nothing}
  />
);

const withOutcome = (outcome: Outcome) => withAttempt({ outcome });

/** The settings after the vault answered a save. */
async function settings(answer: () => Promise<{ last4: string }>) {
  const save = vi.fn(answer);
  const groqKey = createGroqKey({
    vault: { read: () => Promise.resolve(null), save },
    validateKey: () => Promise.resolve({ type: "valid" }),
  });
  // The vault has been read by then.
  await new Promise((resolve) => setTimeout(resolve));
  await groqKey.saveFrom({ value: "" });
  // `saveFrom` does nothing while the vault is being read.
  expect(save).toHaveBeenCalledOnce();
  return <GroqKeySection groqKey={groqKey} />;
}

/** Shows each entry of a fixture, by its name. */
function each<Value>(
  file: string,
  entries: Record<string, Value>,
  show: (value: Value) => React.ReactNode | Promise<React.ReactNode>,
) {
  return Object.entries(entries).map(([name, value]) => ({
    entry: `${file}: ${name}`,
    show: () => show(value),
  }));
}

const entries = [
  ...each("modifier", modifiers, (pressedLast) =>
    withGesture({ kind: "started", pressedLast }),
  ),
  ...each("finished-by", waysToFinish, (by) =>
    withGesture({ ...gestures.finished, by } as Gesture),
  ),
  ...each("cancelled-by", waysToCancel, (by) =>
    withGesture({ ...gestures.cancelled, by } as Gesture),
  ),
  ...each("gesture", gestures, withGesture),
  ...each("hook-status", hookStatuses, (hook) => diagnostics({ hook })),
  ...each("shortcut", shortcuts, (shortcut) => withAttempt({ shortcut })),
  ...each("field-content", contents, (content) =>
    withAttempt({ field: { controlType: "Edit", className: "", content } }),
  ),
  ...each("doubt", doubts, (because) =>
    withOutcome({ kind: "unconfirmed", because }),
  ),
  ...each("refusal", refusals, (because) =>
    withOutcome({ kind: "refused", because }),
  ),
  ...each("outcome", outcomes, withOutcome),
  ...each("attempt", attempts, withAttempt),
  ...each("insertion", insertions, (insertion) => diagnostics({ insertion })),
  ...each("snapshot", snapshots, diagnostics),
  ...each("widget-state", widgetStates, widget),
  ...each("notice", notices, (notice) => widget({ kind: "notice", notice })),
  ...each("problem", problems, (problem) => widget({ kind: "error", problem })),
  ...each("saved-key", savedKeys, (key) =>
    settings(() => Promise.resolve(key)),
  ),
  ...each("key-error", keyErrors, (error) =>
    settings(() => {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- `groq_key.rs` rejects with a string.
      return Promise.reject(error);
    }),
  ),
];

/**
 * An unknown value inside a sentence shows as "undefined". Alone in its element
 * it shows as nothing, maybe followed by the time.
 */
const MISSING_TEXT = /undefined|<(p|strong|dd)\b[^>]*>\s*(<\/\1>|<time)/;

describe.each<Language>(["pt-BR", "en"])("in %s", (language) => {
  test.each(entries)("there is a text for $entry", async ({ show }) => {
    const html = renderToStaticMarkup(
      <LanguageContext value={language}>{await show()}</LanguageContext>,
    );
    expect(html).not.toMatch(MISSING_TEXT);
  });
});
