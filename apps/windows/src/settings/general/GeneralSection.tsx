import type { SettingsChange } from "@openmic/core";
import { useSyncExternalStore } from "react";
import { useStrings } from "../../language";
import type { Options, OptionsState } from "./options";
import { generalStrings } from "./strings";

export function GeneralSection({ options }: { options: Options }) {
  const t = useStrings(generalStrings);
  const state = useSyncExternalStore(
    options.subscribe,
    options.state,
    options.state,
  );
  return (
    <>
      <div className="option">
        <div>
          {t.shortcut}
          <small className="muted">{t.shortcutHint}</small>
        </div>
        <span>
          <kbd>Ctrl</kbd> + <kbd>Win</kbd>
        </span>
      </div>
      {state.type === "ready" && (
        <Switches
          state={state}
          onChange={(change) => void options.change(change)}
        />
      )}
      <div role="status">
        {state.type === "unreadable" && (
          <p className="warning">{t.unreadable}</p>
        )}
        {state.type === "ready" && hasFailed(state) && (
          <p className="warning">{t.failed}</p>
        )}
        {state.type === "ready" && isStartRefused(state) && (
          <p className="warning">{t.startRefused}</p>
        )}
      </div>
    </>
  );
}

type Ready = Extract<OptionsState, { type: "ready" }>;

function hasFailed({ failed }: Ready): boolean {
  return failed?.sounds !== undefined || failed?.windows !== undefined;
}

function isStartRefused({ settings, startsWithWindows }: Ready): boolean {
  const { startWithWindows } = settings.windows;
  return startWithWindows !== null && startWithWindows !== startsWithWindows;
}

function Switches({
  state: { settings, startsWithWindows },
  onChange,
}: {
  state: Ready;
  onChange: (change: SettingsChange) => void;
}) {
  const t = useStrings(generalStrings);
  return (
    <>
      <Switch
        label={t.showFab}
        hint={t.showFabHint}
        isOn={settings.windows.showFab}
        onChange={(showFab) => {
          onChange({ windows: { showFab } });
        }}
      />
      <Switch
        label={t.startWithWindows}
        isOn={startsWithWindows}
        onChange={(startWithWindows) => {
          onChange({ windows: { startWithWindows } });
        }}
      />
      <Switch
        label={t.sounds}
        isOn={settings.sounds}
        onChange={(sounds) => {
          onChange({ sounds });
        }}
      />
    </>
  );
}

function Switch(props: {
  label: string;
  hint?: string;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}) {
  return (
    <label className="option">
      <span>
        {props.label}
        {props.hint && <small className="muted">{props.hint}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={props.isOn}
        onChange={(event) => {
          props.onChange(event.target.checked);
        }}
      />
    </label>
  );
}
