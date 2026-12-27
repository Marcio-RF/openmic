import { getCurrentWindow } from "@tauri-apps/api/window";
import { type ComponentType, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Diagnostics } from "./diagnostics/Diagnostics";
import { LanguageContext } from "./language";
import { interfaceLanguage } from "./native";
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

const language = await interfaceLanguage();
document.documentElement.lang = language;

createRoot(root).render(
  <StrictMode>
    <LanguageContext value={language}>
      <Screen />
    </LanguageContext>
  </StrictMode>,
);
