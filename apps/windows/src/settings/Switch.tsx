export function Switch(props: {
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
