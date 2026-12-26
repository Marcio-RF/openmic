import { useStrings } from "../../language";
import type { Check, Saved } from "./key";
import { groqKeyStrings } from "./strings";

export function KeyStatus({ saved }: { saved: Saved }) {
  const t = useStrings(groqKeyStrings);
  if (saved.type !== "saved") {
    return (
      <p className={saved.type === "unreadable" ? "warning" : "muted"}>
        {t[saved.type]}
      </p>
    );
  }
  const { last4, check } = saved;
  const [tone, message] = describeCheck(check, t);
  return (
    <p>
      {t.saved(last4)} <span className={tone}>{message}</span>
    </p>
  );
}

function describeCheck(
  check: Check,
  t: (typeof groqKeyStrings)["en"],
): [tone: "muted" | "good" | "warning", message: string] {
  if (check === "not-checked") return ["muted", t.notChecked];
  if (check === "checking") return ["muted", t.checking];
  if (check === "failed") return ["warning", t.checkFailed];
  switch (check.type) {
    case "valid":
      return ["good", t.valid];
    case "refused":
      return ["warning", t.refused];
    case "no-connection":
      return ["warning", t.noConnection];
    case "unverified":
      return ["warning", t.unverified(check.status)];
  }
}
