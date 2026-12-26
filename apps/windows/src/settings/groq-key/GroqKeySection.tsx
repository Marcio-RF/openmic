import { type SubmitEvent, useEffect, useRef, useState } from "react";
import { core } from "../../core";
import { useStrings } from "../../language";
import { type SaveError, savedKey, saveKeyFrom } from "./key";
import { KeyStatus, type Saved } from "./KeyStatus";
import { groqKeyStrings } from "./strings";

export function GroqKeySection() {
  const t = useStrings(groqKeyStrings);
  const field = useRef<HTMLInputElement>(null);
  const [saved, setSaved] = useState<Saved>({ type: "loading" });
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Only reads it: Groq is called when the user asks, not when the app opens.
    savedKey().then(
      (key) => {
        setSaved(
          key
            ? { type: "saved", ...key, check: "not-checked" }
            : { type: "none" },
        );
      },
      () => {
        setSaved({ type: "unreadable" });
      },
    );
  }, []);

  async function check(last4: string) {
    setSaved({ type: "saved", last4, check: "checking" });
    try {
      const state = await core.validateKey();
      setSaved(
        state.type === "missing"
          ? { type: "none" }
          : { type: "saved", last4, check: state },
      );
    } catch {
      setSaved({ type: "saved", last4, check: "failed" });
    }
  }

  async function save(input: HTMLInputElement) {
    setSaveError(null);
    const result = await saveKeyFrom(input);
    if ("error" in result) setSaveError(result.error);
    else await check(result.last4);
  }

  /** One at a time, so that no answer is about an older key. */
  function run(action: Promise<void>) {
    setBusy(true);
    void action.finally(() => {
      setBusy(false);
    });
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (field.current && !busy) run(save(field.current));
  }

  return (
    <>
      <form onSubmit={submit}>
        <label htmlFor="groq-key-field">{t.field}</label>
        <div className="row">
          {/* Not controlled, so that the key is never in React state. */}
          <input
            ref={field}
            id="groq-key-field"
            type="password"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" disabled={busy || saved.type === "loading"}>
            {t.save}
          </button>
        </div>
      </form>
      <div role="status">
        {saveError && <p className="warning">{t[saveError]}</p>}
        <KeyStatus saved={saved} />
      </div>
      {saved.type === "saved" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            run(check(saved.last4));
          }}
        >
          {t.check}
        </button>
      )}
      <p>
        <ExternalLink href="https://console.groq.com/keys">
          {t.create}
        </ExternalLink>
      </p>
      <div className="notice">
        <p>{t.notice}</p>
        <ExternalLink href="https://console.groq.com/settings/data-controls">
          {t.dataControls}
        </ExternalLink>
      </div>
      <p className="muted">{t.storage}</p>
    </>
  );
}

/**
 * Opens in the browser of the user. Each address also has to be in
 * `capabilities/settings.json`.
 */
function ExternalLink(props: { href: string; children: string }) {
  return (
    <a href={props.href} target="_blank" rel="noreferrer">
      {props.children}
    </a>
  );
}
