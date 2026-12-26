import { createCore, type HttpResult } from "@openmic/core";
import { invoke } from "@tauri-apps/api/core";

/**
 * The core, with the Windows adapters. It belongs in the settings window, the
 * main webview: the only one that lives for as long as the app.
 */
export const core = createCore({
  // `http.rs`
  http: { send: (request) => invoke<HttpResult>("send_http", { request }) },
});
