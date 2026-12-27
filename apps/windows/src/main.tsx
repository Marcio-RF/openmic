import { getCurrentWindow } from "@tauri-apps/api/window";
import { type ComponentType, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { core } from "./core";
import { Diagnostics } from "./diagnostics/Diagnostics";
import { answerDictations } from "./dictation";
import { LanguageContext } from "./language";
import { finishDictation, interfaceLanguage, onDictation } from "./native";
import { Settings } from "./settings/Settings";
import "./style.css";

/** What each window shows, by the label that `screens.rs` gives it. */
const screens: Record<string, ComponentType> = {
  settings: Settings,
  diagnostics: Diagnostics,
};

const { label } = getCurrentWindow();
const Screen = screens[label];
const root = document.getElementById("root");
if (!Screen || !root) throw new Error(`No screen for the window "${label}"`);

// The main webview, where the core works even while the window is hidden.
if (label === "settings") {
  await answerDictations({ ...core, onDictation, finishDictation });
  // A Ditado does not wait for it.
  void core.refreshModels();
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
