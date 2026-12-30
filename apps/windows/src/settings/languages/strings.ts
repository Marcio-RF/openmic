import { defineStrings } from "../../language";

export const languagesStrings = defineStrings({
  "pt-BR": {
    hint: "Os idiomas em que você dita, em ordem de preferência. Isso não muda o idioma do aplicativo.",
    one: "Com um só idioma, a transcrição é mais precisa e mais rápida.",
    many: "O idioma de cada Ditado é detectado. Se ele não estiver na lista, vale o principal.",
    main: "principal",
    notVerified: "não verificado",
    notVerifiedHint:
      "“Não verificado” é um idioma com que o OpenMic ainda não foi testado.",
    moveUp: "Subir",
    remove: "Remover",
    add: "Adicionar",
    toAdd: "Outro idioma",
    choose: "Escolha um idioma",
    unreadable:
      "Não foi possível ler os seus idiomas, então eles não podem ser mudados agora. Os Ditados usam o idioma do Windows.",
    failed: "Não foi possível mudar os idiomas. Tente de novo.",
  },
  en: {
    hint: "The languages that you dictate in, in order of preference. This does not change the language of the app.",
    one: "With only one language, the transcription is more accurate and faster.",
    many: "The language of each dictation is detected. If it is not in the list, the main one is used.",
    main: "main",
    notVerified: "not verified",
    notVerifiedHint:
      "“Not verified” is a language that OpenMic was not tested with yet.",
    moveUp: "Move up",
    remove: "Remove",
    add: "Add",
    toAdd: "Another language",
    choose: "Choose a language",
    unreadable:
      "Your languages could not be read, so they cannot be changed now. Dictations use the language of Windows.",
    failed: "The languages could not be changed. Try again.",
  },
});
