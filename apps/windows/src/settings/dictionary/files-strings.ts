import type { ImportRefusal } from "@openmic/core";
import { defineStrings } from "../../language";

export const filesStrings = defineStrings({
  "pt-BR": {
    title: "Exportar e importar",
    intro:
      "Leve o Dicionário para outro aparelho ou guarde uma cópia. O arquivo tem só os Termos, suas Formas ouvidas e a origem de cada um. Importar soma ao que já está aqui.",
    export: "Exportar…",
    import: "Importar…",
    finishEdit: "Para importar, salve ou cancele antes a edição do Termo.",
    exported: "Dicionário exportado.",
    failures: {
      "not-exported":
        "Não foi possível salvar o arquivo. Tente de novo ou escolha outra pasta.",
      "not-opened": "Não foi possível abrir o arquivo. Nada foi importado.",
      "not-imported":
        "Não foi possível salvar o que veio do arquivo. O Dicionário continua como estava.",
      invalid:
        "Esse arquivo não é um Dicionário do OpenMic ou está danificado. Nada foi importado.",
      "newer-version":
        "Esse arquivo é de uma versão mais nova do OpenMic. Atualize o OpenMic neste aparelho para importá-lo. Nada foi importado.",
      "too-large":
        "Esse arquivo é grande demais para um Dicionário. Nada foi importado.",
    },
    added: (count: number) =>
      count === 0
        ? "Nenhum Termo novo."
        : count === 1
          ? "1 Termo novo entrou."
          : `${String(count)} Termos novos entraram.`,
    joined: (count: number) =>
      count === 1
        ? "1 Termo que já existia ganhou Formas ouvidas."
        : `${String(count)} Termos que já existiam ganharam Formas ouvidas.`,
    unchanged: (count: number) =>
      count === 1
        ? "1 Termo já existia e não mudou."
        : `${String(count)} Termos já existiam e não mudaram.`,
    refused: (count: number) =>
      count === 1
        ? "1 item do arquivo ficou de fora:"
        : `${String(count)} itens do arquivo ficaram de fora:`,
    more: (count: number) => `e mais ${String(count)}.`,
    refusal: ({ spelling, refusal }: ImportRefusal): string => {
      const form = (heardForm: string) =>
        `“${heardForm}”, Forma ouvida de “${spelling}”`;
      switch (refusal.type) {
        case "no-spelling":
          return "Um Termo sem a grafia correta.";
        case "spelling-is-heard-form":
          return `O Termo “${spelling}”: é uma Forma ouvida de “${refusal.spelling}” e seria sempre trocado.`;
        case "common-word":
          return `${form(refusal.heardForm)}: é uma palavra comum ou um número.`;
        case "heard-form-taken":
          return `${form(refusal.heardForm)}: já é do Termo “${refusal.spelling}”.`;
        case "too-long":
          return refusal.heardForm === null
            ? `O Termo “${spelling}”: é longo demais.`
            : `${form(refusal.heardForm)}: é longa demais.`;
      }
    },
  },
  en: {
    title: "Export and import",
    intro:
      "Take the dictionary to another device or keep a copy. The file only has the terms, their misheard forms and where each one came from. An import adds to what is already here.",
    export: "Export…",
    import: "Import…",
    finishEdit: "To import, first save or cancel the edit of the term.",
    exported: "Dictionary exported.",
    failures: {
      "not-exported":
        "The file could not be saved. Try again or choose another folder.",
      "not-opened": "The file could not be opened. Nothing was imported.",
      "not-imported":
        "What came in the file could not be saved. The dictionary is as it was.",
      invalid:
        "This file is not an OpenMic dictionary or is damaged. Nothing was imported.",
      "newer-version":
        "This file is from a newer version of OpenMic. Update OpenMic on this device to import it. Nothing was imported.",
      "too-large":
        "This file is too large for a dictionary. Nothing was imported.",
    },
    added: (count: number) =>
      count === 0
        ? "No new terms."
        : count === 1
          ? "1 new term was added."
          : `${String(count)} new terms were added.`,
    joined: (count: number) =>
      count === 1
        ? "1 term that was already here got misheard forms."
        : `${String(count)} terms that were already here got misheard forms.`,
    unchanged: (count: number) =>
      count === 1
        ? "1 term was already here and did not change."
        : `${String(count)} terms were already here and did not change.`,
    refused: (count: number) =>
      count === 1
        ? "1 item of the file was left out:"
        : `${String(count)} items of the file were left out:`,
    more: (count: number) => `and ${String(count)} more.`,
    refusal: ({ spelling, refusal }: ImportRefusal): string => {
      const form = (heardForm: string) =>
        `“${heardForm}”, a misheard form of “${spelling}”`;
      switch (refusal.type) {
        case "no-spelling":
          return "A term without its correct spelling.";
        case "spelling-is-heard-form":
          return `The term “${spelling}”: it is a misheard form of “${refusal.spelling}” and would always be replaced.`;
        case "common-word":
          return `${form(refusal.heardForm)}: it is a common word or a number.`;
        case "heard-form-taken":
          return `${form(refusal.heardForm)}: it already belongs to the term “${refusal.spelling}”.`;
        case "too-long":
          return refusal.heardForm === null
            ? `The term “${spelling}”: it is too long.`
            : `${form(refusal.heardForm)}: it is too long.`;
      }
    },
  },
});
