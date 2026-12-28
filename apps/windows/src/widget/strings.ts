import { defineStrings } from "../language";
import type { Notice } from "../native";

export const widgetStrings = defineStrings({
  "pt-BR": {
    fab: "Pronto para ditar",
    recording: "Gravando",
    processing: "Processando",
    done: "Texto inserido",
    notices: {
      copied: "Texto copiado: cole com Ctrl+V",
      notCopied: "O texto se perdeu: não deu para copiá-lo",
      passwordField: "Ditado desativado em campo de senha",
    } satisfies Record<Notice, string>,
    cancel: "Cancelar (Esc)",
    finish: "Concluir",
  },
  en: {
    fab: "Ready to dictate",
    recording: "Recording",
    processing: "Processing",
    done: "Text inserted",
    notices: {
      copied: "Text copied: paste with Ctrl+V",
      notCopied: "The text was lost: it could not be copied",
      passwordField: "Dictation is off in password fields",
    },
    cancel: "Cancel (Esc)",
    finish: "Finish",
  },
});
