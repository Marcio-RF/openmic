import { useEffect, useState } from "react";
import { useStrings } from "../language";
import {
  clearDiagnostics,
  diagnostics,
  insertInFiveSeconds,
  onDiagnostics,
  setInsertOnGesture,
  setPasteWith,
  type Snapshot,
} from "../native";
import { GesturesSection } from "./GesturesSection";
import { InsertionSection } from "./insertion/InsertionSection";
import { diagnosticsStrings } from "./strings";
import "./diagnostics.css";

export function Diagnostics() {
  const t = useStrings(diagnosticsStrings);
  const snapshot = useSnapshot();
  return (
    <main className="diagnostics">
      <h1>{t.title}</h1>
      {snapshot && (
        <>
          <InsertionSection
            insertion={snapshot.insertion}
            insertOnGesture={snapshot.insertOnGesture}
            onInsertOnGesture={(on) => void setInsertOnGesture(on)}
            pasteWith={snapshot.pasteWith}
            onPasteWith={(pasteWith) => void setPasteWith(pasteWith)}
            onInsertLater={() => void insertInFiveSeconds()}
          />
          <GesturesSection
            snapshot={snapshot}
            onClear={() => void clearDiagnostics()}
          />
        </>
      )}
    </main>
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
