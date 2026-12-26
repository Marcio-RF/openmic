import { useStrings } from "../language";
import type { DiagnosticsSnapshot, Gesture, GestureEntry } from "./snapshot";
import { diagnosticsStrings } from "./strings";

export function GesturesSection(props: {
  snapshot: DiagnosticsSnapshot;
  onClear: () => void;
}) {
  const t = useStrings(diagnosticsStrings);
  const { hook, gestures, dictating, holdThresholdMs, slowestCallbackMicros } =
    props.snapshot;
  return (
    <section>
      <p className={hook.status === "failed" ? "warning" : undefined}>
        {hook.status === "failed"
          ? t.hook.failed(hook.message)
          : t.hook[hook.status]}
      </p>
      <p className={dictating ? "dictating on" : "dictating"}>
        {dictating ? t.dictating : t.notDictating}
      </p>
      <p className="muted">
        {t.threshold(holdThresholdMs)}
        <br />
        {t.slowestCallback((slowestCallbackMicros / 1000).toFixed(2))}
      </p>
      <button type="button" onClick={props.onClear}>
        {t.clear}
      </button>
      {gestures.length === 0 && <p className="muted">{t.empty}</p>}
      <ol className="gestures">
        {gestures.map((entry) => (
          <GestureRow
            key={entry.id}
            entry={entry}
            thresholdMs={holdThresholdMs}
          />
        ))}
      </ol>
    </section>
  );
}

function GestureRow(props: { entry: GestureEntry; thresholdMs: number }) {
  const t = useStrings(diagnosticsStrings);
  const { at, gesture } = props.entry;
  const heldMs = "heldMs" in gesture ? gesture.heldMs : null;
  return (
    <li className={gesture.kind}>
      <time>{clockTime(at)}</time>
      <div>
        <strong>{title(gesture, t)}</strong>
        <span className="muted">
          {[
            heldMs !== null && t.held(heldMs),
            "pressedLast" in gesture && t.pressedLast(gesture.pressedLast),
            "releasedFirst" in gesture &&
              t.releasedFirst(gesture.releasedFirst),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {heldMs !== null && (
          <HoldBar heldMs={heldMs} thresholdMs={props.thresholdMs} />
        )}
      </div>
    </li>
  );
}

/** The hold time on a scale with the threshold in the middle. */
function HoldBar(props: { heldMs: number; thresholdMs: number }) {
  const scale = props.thresholdMs * 2;
  const percent = Math.min(100, (props.heldMs / scale) * 100);
  return (
    <div className="hold-bar" aria-hidden="true">
      <div style={{ width: `${String(percent)}%` }} />
    </div>
  );
}

function title(gesture: Gesture, t: (typeof diagnosticsStrings)["en"]): string {
  switch (gesture.kind) {
    case "started":
      return t.started;
    case "handsFree":
      return t.handsFree;
    case "finished":
      return gesture.by === "tap" ? t.finishedByTap : t.finishedByHold;
    case "cancelled":
      return {
        otherKey: t.cancelledByOtherKey,
        esc: t.cancelledByEsc,
        lostRelease: t.cancelledByLostRelease,
      }[gesture.by];
    case "escPassed":
      return t.escPassed;
  }
}

function clockTime(at: number): string {
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, "0");
  const millis = String(date.getMilliseconds()).padStart(3, "0");
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}.${millis}`;
}
