import {
  type SubmitEvent,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { useStrings } from "../../language";
import { onGroqKeyNeeded } from "../../native";
import type { GroqKey } from "./key";
import { KeyStatus } from "./KeyStatus";
import { groqKeyStrings } from "./strings";

export function GroqKeySection({ groqKey }: { groqKey: GroqKey }) {
  const t = useStrings(groqKeyStrings);
  const field = useRef<HTMLInputElement>(null);
  const { saved, saveError, busy } = useSyncExternalStore(
    groqKey.subscribe,
    groqKey.state,
    groqKey.state,
  );

  useEffect(() => {
    const unlisten = onGroqKeyNeeded(() => field.current?.focus());
    return () => {
      void unlisten.then((stop) => {
        stop();
      });
    };
  }, []);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (field.current) void groqKey.saveFrom(field.current);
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
          <button type="submit" disabled={busy}>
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
            void groqKey.check();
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
