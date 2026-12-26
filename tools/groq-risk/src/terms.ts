/**
 * Made-up Dicionários, long enough to weigh on the detection as a real one
 * would but safely under Groq's limit of 224 tokens. They are sent as the
 * spec's `prompt`: only the spellings, with no sentence around them.
 */
const english = [
  "deadline",
  "feedback",
  "pull request",
  "code review",
  "stakeholder",
  "roadmap",
  "backlog",
  "sprint planning",
  "release notes",
  "dashboard",
  "customer success",
  "onboarding",
  "rollout",
  "benchmark",
  "workflow",
  "machine learning",
  "cloud storage",
  "source code",
  "issue tracker",
  "weekly meeting",
  "job interview",
  "bank account",
  "shopping list",
  "weather forecast",
  "birthday party",
  "living room",
  "phone call",
  "train station",
  "health insurance",
  "Thanksgiving",
].join(", ");

const portuguese = [
  "orçamento",
  "reunião",
  "prestação de contas",
  "nota fiscal",
  "boleto",
  "cartório",
  "escritório",
  "fornecedor",
  "folha de pagamento",
  "férias",
  "São João",
  "pão de queijo",
  "feijoada",
  "padaria",
  "conta de luz",
  "condomínio",
  "aniversário",
  "previsão do tempo",
  "lista de compras",
  "sala de estar",
  "plano de saúde",
  "ônibus",
  "Conceição",
  "Florianópolis",
].join(", ");

/** Termos in a language other than the detected one. */
export function termsAgainst(detected: string): {
  language: string;
  prompt: string;
} {
  return detected === "english"
    ? { language: "portuguese", prompt: portuguese }
    : { language: "english", prompt: english };
}

/** Termos in the detected language, or `null` when there are none in it. */
export function termsIn(detected: string): string | null {
  if (detected === "english") return english;
  return detected === "portuguese" ? portuguese : null;
}
