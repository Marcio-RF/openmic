import { createCore } from "@openmic/core";
import { sendHttp, systemLanguage } from "./native";

/**
 * The core, with the Windows adapters. It belongs in the settings window, the
 * main webview: the only one that lives for as long as the app.
 */
export const core = createCore({
  // `http.rs`
  http: { send: sendHttp },
  // `language.rs`
  system: { language: systemLanguage },
});
