import type { TermRefusal } from "@openmic/core";
import { defineStrings } from "../../language";

export const dictionaryStrings = defineStrings({
  "pt-BR": {
    intro:
      "Nomes e termos que o Ditado deve escrever do seu jeito. Valem já no próximo Ditado.",
    newTerm: "Novo Termo",
    editTerm: (spelling: string) => `Editar “${spelling}”`,
    spelling: "Grafia correta",
    heardForms: "Formas ouvidas (opcional, uma por linha)",
    heardFormsHint:
      "Grafias erradas que o Ditado costuma escrever. Elas são sempre trocadas pela correta.",
    add: "Adicionar",
    save: "Salvar alterações",
    cancel: "Cancelar",
    learnedTerms: "Aprendidos recentemente",
    learnedHint:
      "Quando você corrige, no próprio campo, uma palavra que acabou de ditar, a nova grafia entra aqui.",
    allTerms: "Todos os Termos",
    empty: "Nenhum Termo ainda.",
    heardFormsOf: (forms: string) => `Formas ouvidas: ${forms}`,
    edit: "Editar",
    editOne: (spelling: string) => `Editar ${spelling}`,
    remove: "Remover",
    removeOne: (spelling: string) => `Remover ${spelling}`,
    unreadable:
      "Não foi possível ler o seu Dicionário, então ele não pode ser mudado agora. O Ditado continua sem ele.",
    failed: "Não foi possível salvar a mudança. Tente de novo.",
    refusal: (refusal: TermRefusal): string => {
      switch (refusal.type) {
        case "no-spelling":
          return "Escreva a grafia correta do Termo.";
        case "repeated-spelling":
          return `“${refusal.spelling}” já está no Dicionário. Edite esse Termo.`;
        case "spelling-is-heard-form":
          return `Essa grafia é uma Forma ouvida de “${refusal.spelling}” e seria sempre trocada. Tire-a de lá antes.`;
        case "common-word":
          return `“${refusal.heardForm}” é uma palavra comum ou um número. Como Forma ouvida, ela seria trocada também quando você quisesse dizê-la.`;
        case "heard-form-taken":
          return `“${refusal.heardForm}” já é do Termo “${refusal.spelling}”. Uma Forma ouvida só pode ser de um Termo.`;
        case "not-found":
          return "Esse Termo não está mais no Dicionário. Adicione-o de novo, se quiser.";
      }
    },
  },
  en: {
    intro:
      "Names and terms that dictation should write your way. They count from the next dictation on.",
    newTerm: "New term",
    editTerm: (spelling: string) => `Edit “${spelling}”`,
    spelling: "Correct spelling",
    heardForms: "Misheard forms (optional, one per line)",
    heardFormsHint:
      "Wrong spellings that dictation tends to write. They are always replaced by the correct one.",
    add: "Add",
    save: "Save changes",
    cancel: "Cancel",
    learnedTerms: "Recently learned",
    learnedHint:
      "When you correct a word that you just dictated, right in the field, the new spelling comes here.",
    allTerms: "All terms",
    empty: "No terms yet.",
    heardFormsOf: (forms: string) => `Misheard forms: ${forms}`,
    edit: "Edit",
    editOne: (spelling: string) => `Edit ${spelling}`,
    remove: "Remove",
    removeOne: (spelling: string) => `Remove ${spelling}`,
    unreadable:
      "Your dictionary could not be read, so it cannot be changed now. Dictation goes on without it.",
    failed: "The change could not be saved. Try again.",
    refusal: (refusal: TermRefusal): string => {
      switch (refusal.type) {
        case "no-spelling":
          return "Write the correct spelling of the term.";
        case "repeated-spelling":
          return `“${refusal.spelling}” is already in the dictionary. Edit that term.`;
        case "spelling-is-heard-form":
          return `This spelling is a misheard form of “${refusal.spelling}” and would always be replaced. Remove it from there first.`;
        case "common-word":
          return `“${refusal.heardForm}” is a common word or a number. As a misheard form, it would also be replaced when you meant to say it.`;
        case "heard-form-taken":
          return `“${refusal.heardForm}” already belongs to the term “${refusal.spelling}”. A misheard form can only be of one term.`;
        case "not-found":
          return "This term is no longer in the dictionary. Add it again if you want.";
      }
    },
  },
});
