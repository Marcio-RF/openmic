import { core } from "../../core";
import { applySettings, onSettingsChange } from "../../native";
import { createOptions } from "./options";

/** The one of the main webview, which starts it. */
export const appOptions = createOptions({
  core,
  applySettings,
  onSettingsChange,
});
