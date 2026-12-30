import { getCurrentWindow } from "@tauri-apps/api/window";
import { type ComponentType, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { core } from "./core";
import { Diagnostics } from "./diagnostics/Diagnostics";
import { startMainWebview } from "./dictation";
import { LanguageContext } from "./language";
import { finishDictation, interfaceLanguage, onDictation } from "./native";
import { appTermList } from "./settings/dictionary/app-term-list";
import { appOptions } from "./settings/general/app-options";
import { appHistory } from "./settings/history/app-history";
import { Settings } from "./settings/Settings";
import "./style.css";
import { Widget } from "./widget/Widget";

/** What each window shows, by the label that `screens.rs` gives it. */
const screens: Record<string, ComponentType> = {
  settings: Settings,
  widget: Widget,
  diagnostics: Diagnostics,
};

const { label } = getCurrentWindow();
const Screen = screens[label];
const root = document.getElementById("root");
if (!Screen || !root) throw new Error(`No screen for the window "${label}"`);

if (label === "settings") {
  await startMainWebview({
    core,
    onDictation,
    finishDictation,
    options: appOptions,
    history: appHistory,
    termList: appTermList(),
  });
}

const language = await interfaceLanguage();
document.documentElement.lang = language;

createRoot(root).render(
  <StrictMode>
    <LanguageContext value={language}>
      <Screen />
    </LanguageContext>
  </StrictMode>,
);
