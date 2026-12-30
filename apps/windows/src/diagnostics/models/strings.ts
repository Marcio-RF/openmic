import type {
  AskedModel,
  ModelsFileDiagnosis,
  ModelsFileRead,
  SkippedModel,
  TryFailure,
} from "@openmic/core";
import { defineStrings } from "../../language";

/** The text of each variant. One with a status has a function. */
type TextsOf<Variant extends { type: string }> = {
  [Type in Variant["type"]]: Type extends "status"
    ? (status: number) => string
    : string;
};

export const modelsStrings = defineStrings({
  "pt-BR": {
    lastDictation: "Último Ditado",
    dictationHelp:
      "Só aparece aqui o Ditado cuja gravação chegou à transcrição. O texto ditado não aparece.",
    noDictation: "Nenhum Ditado ainda.",
    transcription: "Transcrição",
    cleanup: "Limpeza",
    notRun: "Não aconteceu",
    roles: {
      default: "padrão",
      reserve: "reserva",
    } satisfies Record<AskedModel["role"], string>,
    answered: (model: string) => `${model} respondeu`,
    noneAnswered: "Nenhum modelo deu um resultado",
    failed: (model: string, why: string) => `${model} falhou: ${why}`,
    failures: {
      timeout: "tempo esgotado",
      "network-error": "sem rede",
      "no-key": "não há Chave Groq",
      "not-sent": "o pedido não pôde ser enviado",
      status: (status) => `a Groq respondeu ${String(status)}`,
      unusable: "a resposta (200) não serve: ilegível, vazia ou cortada",
    } satisfies TextsOf<TryFailure>,
    skipped: (model: string, why: string) => `${model} não foi chamado: ${why}`,
    skipReasons: {
      offline: "está marcado como fora de linha",
      limit: "está no limite de uso",
    } satisfies Record<SkippedModel["because"], string>,
    modelsFile: "Arquivo de modelos",
    notKnown: "Ainda não se sabe.",
    inUse: "Em uso",
    files: {
      stored: "O guardado, que veio do repositório",
      embedded: "A cópia que vem com o app",
    } satisfies Record<ModelsFileDiagnosis["inUse"], string>,
    lastRead: "Última leitura",
    noRead: "Nenhuma",
    earlierRead: "Antes de o app abrir; o resultado não fica guardado",
    reads: {
      valid: "Arquivo válido",
      invalid: "Arquivo inválido",
      status: (status) => `O servidor respondeu ${String(status)}`,
      "network-error": "Sem rede",
      timeout: "Tempo esgotado",
      "not-sent": "O pedido não pôde ser enviado",
    } satisfies TextsOf<ModelsFileRead>,
  },
  en: {
    lastDictation: "Last dictation",
    dictationHelp:
      "Only a dictation whose recording got to the transcription is shown here. The dictated text is not shown.",
    noDictation: "No dictation yet.",
    transcription: "Transcription",
    cleanup: "Cleanup",
    notRun: "Did not happen",
    roles: { default: "default", reserve: "reserve" },
    answered: (model: string) => `${model} answered`,
    noneAnswered: "No model gave a result",
    failed: (model: string, why: string) => `${model} failed: ${why}`,
    failures: {
      timeout: "timed out",
      "network-error": "no network",
      "no-key": "there is no Groq key",
      "not-sent": "the request could not be sent",
      status: (status) => `Groq answered ${String(status)}`,
      unusable:
        "the answer (200) cannot be used: unreadable, empty or cut short",
    },
    skipped: (model: string, why: string) => `${model} was not asked: ${why}`,
    skipReasons: {
      offline: "it is marked as offline",
      limit: "it is at its usage limit",
    },
    modelsFile: "Models file",
    notKnown: "Not known yet.",
    inUse: "In use",
    files: {
      stored: "The stored one, from the repository",
      embedded: "The copy that comes with the app",
    },
    lastRead: "Last read",
    noRead: "None",
    earlierRead: "Before the app opened; the result is not kept",
    reads: {
      valid: "Valid file",
      invalid: "Invalid file",
      status: (status) => `The server answered ${String(status)}`,
      "network-error": "No network",
      timeout: "Timed out",
      "not-sent": "The request could not be sent",
    },
  },
});

export type ModelsTexts = (typeof modelsStrings)["en"];
