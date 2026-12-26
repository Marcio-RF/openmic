import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { useStrings } from "../language";
import { GesturesSection } from "./GesturesSection";
import type { DiagnosticsSnapshot } from "./snapshot";
import { diagnosticsStrings } from "./strings";
import "./diagnostics.css";

export function Diagnostics() {
  const t = useStrings(diagnosticsStrings);
  const snapshot = useSnapshot();
  return (
    <main>
      <h1>{t.title}</h1>
      {snapshot && (
        <GesturesSection
          snapshot={snapshot}
          onClear={() => void invoke("clear_diagnostics")}
        />
      )}
    </main>
  );
}

function useSnapshot(): DiagnosticsSnapshot | undefined {
  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot>();
  useEffect(() => {
    let active = true;
    const update = (next: DiagnosticsSnapshot) => {
      if (active) setSnapshot(next);
    };
    const unlisten = listen<DiagnosticsSnapshot>("diagnostics", (event) => {
      update(event.payload);
    });
    // Only after the listener is in place, so that no change is missed.
    void unlisten
      .then(() => invoke<DiagnosticsSnapshot>("diagnostics"))
      .then(update);
    return () => {
      active = false;
      void unlisten.then((stop) => {
        stop();
      });
    };
  }, []);
  return snapshot;
}
