import { defineStrings } from "../../language";

export const groqKeyStrings = defineStrings({
  "pt-BR": {
    field: "Chave da Groq",
    save: "Salvar e verificar",
    check: "Verificar a chave",
    create: "Criar uma chave em console.groq.com",
    storage:
      "A chave fica no Gerenciador de Credenciais do Windows. Depois de salva, o OpenMic só mostra os últimos 4 caracteres.",
    loading: "Procurando a chave salva…",
    none: "Nenhuma chave salva.",
    unreadable: "O Windows não conseguiu ler a chave salva.",
    saved: (last4: string) => `Chave salva, com final ${last4}.`,
    notChecked: "Falta verificar se ela funciona.",
    checking: "Verificando com a Groq…",
    valid: "A chave funciona.",
    refused:
      "A Groq recusou a chave. Confira se você copiou a chave inteira ou crie outra.",
    noConnection: "Sem conexão: não deu para verificar a chave agora.",
    unverified: (status: number) =>
      `A Groq não confirmou a chave agora (resposta ${String(status)}). Tente de novo mais tarde.`,
    checkFailed: "Não foi possível verificar a chave.",
    malformed:
      "Isso não parece uma chave da Groq, e nada foi salvo. Copie a chave inteira e cole de novo.",
    vault:
      "O Windows não confirmou que salvou a chave nova. Confira abaixo o que está salvo e, se preciso, tente de novo.",
    // Fixed text of the spec (#19). Do not change it here alone.
    notice:
      "Seu áudio e seu texto são enviados à Groq com a sua chave. Por padrão ela não os guarda, mas pode retê-los por até 30 dias para investigar falhas ou abuso. Você pode desativar isso na sua conta.",
    dataControls: "Abrir os Data Controls da Groq",
  },
  en: {
    field: "Groq key",
    save: "Save and check",
    check: "Check the key",
    create: "Create a key at console.groq.com",
    storage:
      "The key stays in Windows Credential Manager. Once it is saved, OpenMic only shows its last 4 characters.",
    loading: "Looking for the saved key…",
    none: "No key saved.",
    unreadable: "Windows could not read the saved key.",
    saved: (last4: string) => `Key saved, ending in ${last4}.`,
    notChecked: "It still has to be checked.",
    checking: "Checking with Groq…",
    valid: "The key works.",
    refused:
      "Groq refused the key. Make sure that you copied the whole key, or create another one.",
    noConnection: "No connection: the key could not be checked now.",
    unverified: (status: number) =>
      `Groq did not confirm the key now (response ${String(status)}). Try again later.`,
    checkFailed: "The key could not be checked.",
    malformed:
      "This does not look like a Groq key, and nothing was saved. Copy the whole key and paste it again.",
    vault:
      "Windows did not confirm that it saved the new key. See below what is saved, and try again if needed.",
    notice:
      "Your audio and your text are sent to Groq with your key. By default Groq does not keep them, but it may retain them for up to 30 days to investigate failures or abuse. You can turn this off in your account.",
    dataControls: "Open Groq's Data Controls",
  },
});
