import { createCore } from "@openmic/core";
import {
  readDocument,
  sendHttp,
  systemLanguage,
  writeDocument,
} from "./native";

/**
 * The core, with the Windows adapters. It belongs in the settings window, the
 * main webview: the only one that lives for as long as the app.
 */
export const core = createCore({
  // `http.rs`
  http: { send: sendHttp },
  // `storage.rs`
  storage: { read: readDocument, write: writeDocument },
  clock: { now: () => Date.now() },
  // `language.rs`
  system: { language: systemLanguage },
});
