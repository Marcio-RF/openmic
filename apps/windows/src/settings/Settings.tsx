import { useStrings } from "../language";
import { settingsStrings } from "./strings";

export function Settings() {
  const t = useStrings(settingsStrings);
  return (
    <main>
      <h1>{t.title}</h1>
      <p>{t.shortcut}</p>
      <p>{t.nothingYet}</p>
    </main>
  );
}
