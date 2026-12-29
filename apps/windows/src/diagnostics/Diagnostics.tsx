import { useEffect, useState } from "react";
import { useStrings } from "../language";
import {
  clearDiagnostics,
  diagnostics,
  onDiagnostics,
  type Snapshot,
} from "../native";
import { GesturesSection } from "./GesturesSection";
import { InsertionSection } from "./insertion/InsertionSection";
import { LastDictationSection } from "./models/LastDictationSection";
import { ModelsFileSection } from "./models/ModelsFileSection";
import { diagnosticsStrings } from "./strings";
import "./diagnostics.css";

export function Diagnostics() {
  const t = useStrings(diagnosticsStrings);
  const snapshot = useSnapshot();
  return (
    <main className="diagnostics">
      <h1>{t.title}</h1>
      {snapshot && <Sections snapshot={snapshot} />}
    </main>
  );
}

export function Sections({ snapshot }: { snapshot: Snapshot }) {
  return (
    <>
      <LastDictationSection dictation={snapshot.dictation} />
      <InsertionSection insertion={snapshot.insertion} />
      <ModelsFileSection modelsFile={snapshot.modelsFile} />
      <GesturesSection
        snapshot={snapshot}
        onClear={() => void clearDiagnostics()}
      />
    </>
  );
}

function useSnapshot(): Snapshot | undefined {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useEffect(() => {
    let active = true;
    const update = (next: Snapshot) => {
      if (active) setSnapshot(next);
    };
    const unlisten = onDiagnostics(update);
    // Only after the listener is in place, so that no change is missed.
    void unlisten.then(() => diagnostics()).then(update);
    return () => {
      active = false;
      void unlisten.then((stop) => {
        stop();
      });
    };
  }, []);
  return snapshot;
}
