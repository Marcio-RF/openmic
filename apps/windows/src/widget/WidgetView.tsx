import type { CSSProperties, ReactNode } from "react";
import { useStrings } from "../language";
import { widgetStrings } from "./strings";
import type { View } from "./view";

export function WidgetView(props: {
  view: View;
  onCancel: () => void;
  onFinish: () => void;
}) {
  const t = useStrings(widgetStrings);
  const { state, levels } = props.view;
  if (state.kind === "idle") return null;

  const cancel = (
    <RoundButton name="cancel" label={t.cancel} onClick={props.onCancel}>
      <path d="M6 6l12 12M18 6L6 18" />
    </RoundButton>
  );
  return (
    <>
      {state.kind !== "done" && cancel}
      <div
        className={`circle ${state.kind}`}
        style={{ "--level": levels[0] } as CSSProperties}
      >
        {state.kind === "recording" && <Wave levels={levels} />}
        {state.kind === "processing" && (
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
      {state.kind === "recording" && (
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
