import { core } from "../../core";
import { copyText } from "../../native";
import { appOptions } from "../general/app-options";
import { createHistory } from "./history";

/** The one of the main webview, which loads it. */
export const appHistory = createHistory({
  core,
  options: appOptions,
  copyText,
});
