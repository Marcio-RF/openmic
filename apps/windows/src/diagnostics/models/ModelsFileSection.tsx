import type { ModelsFileDiagnosis, ModelsFileRead } from "@openmic/core";
import { use } from "react";
import { LanguageContext, useStrings } from "../../language";
import { modelsStrings, type ModelsTexts } from "./strings";

export function ModelsFileSection({
  modelsFile,
}: {
  modelsFile: ModelsFileDiagnosis | null;
}) {
  const t = useStrings(modelsStrings);
  return (
    <section className="facts">
      <h2>{t.modelsFile}</h2>
      {modelsFile ? (
        <dl>
          <dt>{t.inUse}</dt>
          <dd>{t.files[modelsFile.inUse]}</dd>
          <dt>{t.lastRead}</dt>
          <LastRead read={modelsFile.lastRead} />
        </dl>
      ) : (
        <p>{t.notKnown}</p>
      )}
    </section>
  );
}

function LastRead({ read }: { read: ModelsFileDiagnosis["lastRead"] }) {
  const t = useStrings(modelsStrings);
  const language = use(LanguageContext);
  if (!read) return <dd>{t.noRead}</dd>;
  // It may be of another day.
  const time = new Date(read.at).toLocaleString(language);
  return (
    <dd>
      {read.outcome ? describe(read.outcome, t) : t.earlierRead}{" "}
      <time>{time}</time>
    </dd>
  );
}

function describe(outcome: ModelsFileRead, t: ModelsTexts): string {
  return outcome.type === "status"
    ? t.reads.status(outcome.status)
    : t.reads[outcome.type];
}
