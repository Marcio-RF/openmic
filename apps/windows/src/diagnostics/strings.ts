import { defineStrings } from "../language";
import type { Modifier } from "./snapshot";

const keyNames: Record<Modifier, string> = { ctrl: "Ctrl", win: "Win" };

export const diagnosticsStrings = defineStrings({
  "pt-BR": {
    title: "Diagnóstico",
    hook: {
      starting: "Iniciando a escuta do teclado…",
      listening: "Escutando o teclado",
      failed: (message: string) => `A escuta do teclado falhou: ${message}`,
    },
    dictating: "Ditado em curso",
    notDictating: "Nenhum Ditado em curso",
    threshold: (ms: number) =>
      `Menos de ${String(ms)} ms é tocar; a partir daí é segurar.`,
    slowestCallback: (ms: string) =>
      `Resposta mais lenta ao teclado: ${ms} ms (o Windows desliga a escuta perto de 1000 ms).`,
    clear: "Limpar lista",
    empty: "Pressione Ctrl+Win ou Esc em qualquer app.",
    started: "Ditado começou",
    handsFree: "Tocou: o Ditado continua até um novo toque",
    finishedByTap: "Tocou de novo: Ditado concluído",
    finishedByHold: "Segurou para falar: Ditado concluído",
    cancelledByOtherKey: "Cancelado por outra tecla",
    cancelledByEsc: "Cancelado pelo Esc",
    cancelledByLostRelease:
      "Cancelado: o Windows não avisou quando as teclas foram soltas",
    escPassed: "Esc ignorado: não havia Ditado para cancelar",
    pressedLast: (key: Modifier) => `${keyNames[key]} desceu por último`,
    releasedFirst: (key: Modifier) => `${keyNames[key]} foi solto primeiro`,
    held: (ms: number) => `Ctrl+Win por ${String(ms)} ms`,
  },
  en: {
    title: "Diagnostics",
    hook: {
      starting: "Starting to listen to the keyboard…",
      listening: "Listening to the keyboard",
      failed: (message: string) =>
        `Listening to the keyboard failed: ${message}`,
    },
    dictating: "Dictation in progress",
    notDictating: "No dictation in progress",
    threshold: (ms: number) =>
      `Under ${String(ms)} ms is a tap; from there on it is a hold.`,
    slowestCallback: (ms: string) =>
      `Slowest response to the keyboard: ${ms} ms (Windows stops the listening near 1000 ms).`,
    clear: "Clear list",
    empty: "Press Ctrl+Win or Esc in any app.",
    started: "Dictation started",
    handsFree: "Tapped: dictation goes on until the next tap",
    finishedByTap: "Tapped again: dictation finished",
    finishedByHold: "Held to talk: dictation finished",
    cancelledByOtherKey: "Cancelled by another key",
    cancelledByEsc: "Cancelled by Esc",
    cancelledByLostRelease:
      "Cancelled: Windows did not report when the keys were released",
    escPassed: "Esc ignored: there was no dictation to cancel",
    pressedLast: (key: Modifier) => `${keyNames[key]} went down last`,
    releasedFirst: (key: Modifier) => `${keyNames[key]} was released first`,
    held: (ms: number) => `Ctrl+Win for ${String(ms)} ms`,
  },
});
