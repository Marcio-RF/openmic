import { useEffect, useReducer } from "react";
import {
  actOnError,
  cancelDictation,
  discardError,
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

/** Its window is in `widget.rs`, which shows it except at `idle`. */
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
        onAct={() => void actOnError()}
        onDiscard={() => void discardError()}
      />
    </main>
  );
}

/**
 * A button, or the circle. The place is in the pixels of the monitor, and the
 * page has its own.
 */
function buttonAt(x: number, y: number): HTMLElement | null {
  const element = document.elementFromPoint(
    x / devicePixelRatio,
    y / devicePixelRatio,
  );
  return element?.closest<HTMLElement>("button, .circle") ?? null;
}
