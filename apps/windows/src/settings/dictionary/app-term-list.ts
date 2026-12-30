import { core } from "../../core";
import { createTermList, type TermList } from "./term-list";

let termList: TermList | undefined;

/**
 * One for as long as the app lives. It reads the Dicionário as it is made, and
 * only the main webview may do that.
 */
export const appTermList = () => (termList ??= createTermList(core));
