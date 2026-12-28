import type { CSSProperties, ReactNode } from "react";
import { useStrings } from "../language";
import type { Notice, Problem } from "../native";
import { widgetStrings } from "./strings";
import type { View } from "./view";

export function WidgetView(props: {
  view: View;
  onCancel: () => void;
  onFinish: () => void;
  onAct: () => void;
  onDiscard: () => void;
}) {
  const t = useStrings(widgetStrings);
  const { state, levels } = props.view;
  if (state.kind === "idle") return null;
  if (state.kind === "notice")
    return (
      <>
        <p className="balloon" role="status">
          {t.notices[state.notice]}
        </p>
        <div className="circle notice">
          <Icon>{noticeIcons[state.notice]}</Icon>
        </div>
      </>
    );
  if (state.kind === "error") {
    const { problem } = state;
    const action = actions[problem.kind];
    return (
      <>
        <div className="balloon" role="alert">
          <p className="title">{t.problems[problem.kind]}</p>
          {problem.kind === "rateLimited" && problem.minutes !== null && (
            <p>{t.backIn(problem.minutes)}</p>
          )}
          <div className="actions">
            {action && (
              <button type="button" className="act" onClick={props.onAct}>
                {t[action]}
              </button>
            )}
            <button type="button" onClick={props.onDiscard}>
              {t.discard}
            </button>
          </div>
        </div>
        <div className="circle error" aria-hidden="true">
          !
        </div>
      </>
    );
  }

  const isRecording = state.kind === "recording" || state.kind === "ending";
  const isProcessing = state.kind === "processing";
  const cancel = (
    <RoundButton name="cancel" label={t.cancel} onClick={props.onCancel}>
      <path d="M6 6l12 12M18 6L6 18" />
    </RoundButton>
  );
  return (
    <>
      {(isRecording || (isProcessing && state.canCancel)) && cancel}
      <div
        className={`circle ${state.kind}`}
        style={{ "--level": levels[0] } as CSSProperties}
        // It is where the FAB was, so another click there finishes the Ditado.
        onClick={isRecording ? props.onFinish : undefined}
      >
        {state.kind === "recording" && <Wave levels={levels} />}
        {/* A screen reader would say each second. */}
        {state.kind === "ending" && (
          <b aria-hidden="true">{clock(state.secondsLeft)}</b>
        )}
        {(isProcessing || state.kind === "fab") && (
          <Icon>
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </Icon>
        )}
        {state.kind === "done" && (
          <Icon>
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </Icon>
        )}
      </div>
      {isRecording && (
        <RoundButton name="finish" label={t.finish} onClick={props.onFinish}>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </RoundButton>
      )}
      <p className="spoken" role="status">
        {t[state.kind]}
      </p>
    </>
  );
}

/** What Rust does with `actOnError`. */
const actions = {
  noConnection: "retry",
  rateLimited: "retry",
  keyRefused: "openSettings",
  unavailable: "retry",
  textLost: "retry",
  microphone: "openPrivacy",
  recordingFailed: null,
} as const satisfies Record<Problem["kind"], string | null>;

const info = <path d="M12 5v.5M12 10v9" />;

const clipboard = (
  <>
    <rect x="5" y="5" width="14" height="16" rx="2" />
    <path d="M9 5V3h6v2M9 12h6M9 16h4" />
  </>
);

const noticeIcons: Record<Notice, ReactNode> = {
  copied: clipboard,
  copiedWithoutCleanup: clipboard,
  endMissing: info,
  passwordField: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </>
  ),
  nothingHeard: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 3l16 18" />
    </>
  ),
  insertedWithoutCleanup: info,
  cleanupUnavailable: info,
};

/** Such as `0:30`. */
function clock(seconds: number): string {
  const rest = String(seconds % 60).padStart(2, "0");
  return `${String(Math.floor(seconds / 60))}:${rest}`;
}

/** The newest level is in the middle, and moves to both sides. */
function Wave({ levels }: { levels: readonly number[] }) {
  return (
    <div className="wave" aria-hidden="true">
      {[...levels.slice(1).reverse(), ...levels].map((level, index) => (
        <i key={index} style={{ "--level": level } as CSSProperties} />
      ))}
    </div>
  );
}

function RoundButton(props: {
  name: "cancel" | "finish";
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={props.name}
      aria-label={props.label}
      onClick={props.onClick}
    >
      <Icon>{props.children}</Icon>
    </button>
  );
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  );
}
