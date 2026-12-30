import type {
  AskedModel,
  DictationDiagnosis,
  StepDiagnosis,
  TryFailure,
} from "@openmic/core";
import { useStrings } from "../../language";
import { modelsStrings, type ModelsTexts } from "./strings";

export function LastDictationSection({
  dictation,
}: {
  dictation: DictationDiagnosis | null;
}) {
  const t = useStrings(modelsStrings);
  return (
    <section className="facts">
      <h2>{t.lastDictation}</h2>
      {dictation ? (
        <dl>
          <dt>{t.transcription}</dt>
          <Step step={dictation.transcription} />
          <dt>{t.cleanup}</dt>
          <Step step={dictation.cleanup} />
        </dl>
      ) : (
        <p>{t.noDictation}</p>
      )}
      <p className="muted">{t.dictationHelp}</p>
    </section>
  );
}

/** One line for each thing that happened, in order. */
function Step({ step }: { step: StepDiagnosis }) {
  const t = useStrings(modelsStrings);
  if (step.type === "not-run") return <dd>{t.notRun}</dd>;
  const { defaultSkipped, failures, answeredBy } = step;
  const nameOf = ({ model, role }: AskedModel) => `${model} (${t.roles[role]})`;
  return (
    <>
      {defaultSkipped && (
        <dd>
          {t.skipped(
            nameOf({ model: defaultSkipped.model, role: "default" }),
            t.skipReasons[defaultSkipped.because],
          )}
        </dd>
      )}
      {failures.map((failed) => (
        // Each model is asked once at most.
        <dd key={failed.role}>
          {t.failed(nameOf(failed), describe(failed.failure, t))}
        </dd>
      ))}
      <dd className={answeredBy ? undefined : "warning"}>
        {answeredBy ? t.answered(nameOf(answeredBy)) : t.noneAnswered}
      </dd>
    </>
  );
}

function describe(failure: TryFailure, t: ModelsTexts): string {
  return failure.type === "status"
    ? t.failures.status(failure.status)
    : t.failures[failure.type];
}
