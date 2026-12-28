import { defineStrings } from "../language";
import type { Notice, Problem } from "../native";

export const widgetStrings = defineStrings({
  "pt-BR": {
    fab: "Pronto para ditar",
    recording: "Gravando",
    ending: "Gravando: para em 30 segundos",
    processing: "Processando",
    done: "Texto inserido",
    notices: {
      copied: "Texto copiado: cole com Ctrl+V",
      passwordField: "Ditado desativado em campo de senha",
      nothingHeard: "Nada ouvido",
      insertedWithoutCleanup: "Inserido sem Limpeza",
      cleanupUnavailable:
        "Limpeza indisponível no momento. O texto entra sem Limpeza.",
    } satisfies Record<Notice, string>,
    problems: {
      noConnection: "Sem conexão",
      rateLimited: "Limite da Groq atingido",
      keyRefused: "Chave Groq inválida",
      unavailable: "Transcrição indisponível",
      textLost: "O texto não entrou nem foi copiado",
      microphone: "Microfone indisponível",
    } satisfies Record<Problem["kind"], string>,
    backIn: (minutes: number) => `Volta em ${String(minutes)} min`,
    retry: "Tentar de novo",
    openSettings: "Configurações",
    openPrivacy: "Abrir privacidade",
    discard: "Descartar",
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
      passwordField: "Dictation is off in password fields",
      nothingHeard: "Nothing heard",
      insertedWithoutCleanup: "Inserted without cleanup",
      cleanupUnavailable:
        "Cleanup is unavailable right now. The text goes in without it.",
    },
    problems: {
      noConnection: "No connection",
      rateLimited: "Groq limit reached",
      keyRefused: "Invalid Groq key",
      unavailable: "Transcription unavailable",
      textLost: "The text was not inserted or copied",
      microphone: "Microphone unavailable",
    },
    backIn: (minutes) => `Back in ${String(minutes)} min`,
    retry: "Try again",
    openSettings: "Settings",
    openPrivacy: "Privacy settings",
    discard: "Discard",
    cancel: "Cancel (Esc)",
    finish: "Finish",
  },
});
