import { defineStrings } from "../language";
import type { Notice } from "../native";

export const widgetStrings = defineStrings({
  "pt-BR": {
    fab: "Pronto para ditar",
    recording: "Gravando",
    ending: "Gravando: para em 30 segundos",
    processing: "Processando",
    done: "Texto inserido",
    notices: {
      copied: "Texto copiado: cole com Ctrl+V",
      notCopied: "O texto se perdeu: não deu para copiá-lo",
      passwordField: "Ditado desativado em campo de senha",
      nothingHeard: "Nada ouvido",
    } satisfies Record<Notice, string>,
    cancel: "Cancelar (Esc)",
    finish: "Concluir",
  },
  en: {
    fab: "Ready to dictate",
    recording: "Recording",
    ending: "Recording: it stops in 30 seconds",
    processing: "Processing",
    done: "Text inserted",
    notices: {
      copied: "Text copied: paste with Ctrl+V",
      notCopied: "The text was lost: it could not be copied",
      passwordField: "Dictation is off in password fields",
      nothingHeard: "Nothing heard",
    },
    cancel: "Cancel (Esc)",
    finish: "Finish",
  },
});
