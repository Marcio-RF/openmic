import { savedGroqKey, saveGroqKey } from "../../native";
import type { Vault } from "./key";

/** The commands of `groq_key.rs`. No command gives the key back. */
export const vault: Vault = {
  read: savedGroqKey,
  save: saveGroqKey,
};
