import { defineStrings } from "../../language";
import type { Failure, ItemNote, Question } from "./history";

export const historyStrings = defineStrings({
  "pt-BR": {
    keep: "Guardar os Ditados no Histórico",
    keepHint:
      "Os últimos 50, por até 7 dias, só neste PC. O áudio não é guardado.",
    questions: {
      turnOff: {
        text: "Desligar o Histórico apaga agora todos os Ditados que ele guarda. Não dá para desfazer.",
        confirm: "Desligar e apagar",
      },
      clear: {
        text: "Apagar todos os Ditados do Histórico? Não dá para desfazer.",
        confirm: "Apagar tudo",
      },
    } satisfies Record<Question, { text: string; confirm: string }>,
    cancel: "Cancelar",
    empty: "Nenhum Ditado nos últimos 7 dias.",
    off: "O Histórico está desligado e não guarda nenhum Ditado.",
    settingsUnreadable:
      "Não foi possível ler as suas opções, então o Histórico não guarda novos Ditados.",
    unreadable:
      "Não foi possível ler o Histórico, então ele não guarda novos Ditados. Para recomeçar, apague tudo.",
    failures: {
      turnOn: "Não foi possível ligar o Histórico. Tente de novo.",
      turnOff:
        "Não foi possível desligar o Histórico, que continua ligado. Tente de novo.",
      clear: "Não foi possível apagar o Histórico. Tente de novo.",
    } satisfies Record<Failure, string>,
    withoutCleanup: "Sem Limpeza",
    rawText: "Texto cru",
    copy: "Copiar",
    copyRaw: "Copiar texto cru",
    delete: "Apagar",
    clear: "Apagar tudo",
    notes: {
      copied: "Texto copiado",
      notCopied: "Não foi possível copiar. Tente de novo.",
      notDeleted: "Não foi possível apagar. Tente de novo.",
    } satisfies Record<ItemNote, string>,
  },
  en: {
    keep: "Keep dictations in the history",
    keepHint:
      "The last 50, for up to 7 days, only on this PC. The audio is not kept.",
    questions: {
      turnOff: {
        text: "Turning the history off deletes all the dictations in it now. This cannot be undone.",
        confirm: "Turn off and delete",
      },
      clear: {
        text: "Delete all the dictations in the history? This cannot be undone.",
        confirm: "Delete all",
      },
    },
    cancel: "Cancel",
    empty: "No dictations in the last 7 days.",
    off: "The history is off and keeps no dictations.",
    settingsUnreadable:
      "Your options could not be read, so the history keeps no new dictations.",
    unreadable:
      "The history could not be read, so it keeps no new dictations. To start over, delete all.",
    failures: {
      turnOn: "The history could not be turned on. Try again.",
      turnOff:
        "The history could not be turned off, and it is still on. Try again.",
      clear: "The history could not be deleted. Try again.",
    },
    withoutCleanup: "Without cleanup",
    rawText: "Raw text",
    copy: "Copy",
    copyRaw: "Copy raw text",
    delete: "Delete",
    clear: "Delete all",
    notes: {
      copied: "Text copied",
      notCopied: "The text could not be copied. Try again.",
      notDeleted: "The dictation could not be deleted. Try again.",
    },
  },
});
