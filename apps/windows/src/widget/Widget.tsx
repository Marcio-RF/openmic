import { useEffect, useReducer } from "react";
import {
  cancelDictation,
  finishRecording,
  onAudioLevel,
  onWidgetPress,
  onWidgetState,
  widgetState,
} from "../native";
import { createClicker } from "./clicker";
import { emptyView, nextView } from "./view";
import { WidgetView } from "./WidgetView";
import "./widget.css";

/** Its window is in `widget.rs`, which shows it only while there is a state. */
export function Widget() {
  const [view, change] = useReducer(nextView, emptyView);
  useEffect(() => {
    const listening = Promise.all([
      onWidgetState((state) => {
        change({ state });
      }),
      onAudioLevel((level) => {
        change({ level });
      }),
      onWidgetPress(createClicker(buttonAt)),
    ]);
    // Only after the listeners are in place, so that no state is missed.
    void listening.then(widgetState).then((state) => {
      change({ state });
    });
    return () => {
      void listening.then((stops) => {
        for (const stop of stops) stop();
      });
    };
  }, []);
  return (
    <main className="widget">
      <WidgetView
        view={view}
        onCancel={() => void cancelDictation()}
        onFinish={() => void finishRecording()}
      />
    </main>
  );
}

/** The place is in the pixels of the monitor, and the page has its own. */
function buttonAt(x: number, y: number): HTMLButtonElement | null {
  const element = document.elementFromPoint(
    x / devicePixelRatio,
    y / devicePixelRatio,
  );
  return element?.closest("button") ?? null;
}
