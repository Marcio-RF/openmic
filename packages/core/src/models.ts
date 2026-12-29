import embedded from "./models.v1.json" with { type: "json" };

/**
 * The file `models.v1.json`, which says what each step of a Ditado asks Groq
 * for. The apps that are installed read this format: a change that they would
 * refuse needs a `models.v2.json` (ADR 0004). They drop a field that they do
 * not know, so an optional one can be added. They refuse a parameter that they
 * do not know, because the model would not work as it was tested.
 */
export interface ModelsFile {
  transcription: Choices<ModelChoice>;
  /** The Limpeza. */
  cleanup: Choices<PromptedModelChoice>;
}

export type Step = keyof ModelsFile;

export interface Choices<Choice> {
  default: Choice;
  reserve: Choice;
}

export interface ModelChoice {
  model: string;
  parameters: ModelParameters;
}

/** Each model has the prompt that was tested with it. */
export interface PromptedModelChoice extends ModelChoice {
  prompt: string;
}

/** The closed list: the file cannot add anything else to a request. */
export interface ModelParameters {
  temperature?: number;
  reasoning_effort?: string;
  reasoning_format?: string;
  include_reasoning?: boolean;
}

const PARAMETER_TYPES: Record<keyof ModelParameters, string> = {
  temperature: "number",
  reasoning_effort: "string",
  reasoning_format: "string",
  include_reasoning: "boolean",
};

type ParameterName = keyof ModelParameters;

/** The other parameters mean nothing to a transcription model. */
const OF_TRANSCRIPTION: ParameterName[] = ["temperature"];
const OF_CLEANUP = Object.keys(PARAMETER_TYPES) as ParameterName[];

/** The message says where in the file the problem is. */
export class InvalidModelsError extends Error {
  override readonly name = "InvalidModelsError";
}

/** The only way a models file enters the core. */
export function parseModels(file: unknown): ModelsFile {
  const steps = fieldsOf(file, "file", ["transcription", "cleanup"]);
  return {
    transcription: choices(steps.transcription, "transcription", modelChoice),
    cleanup: choices(steps.cleanup, "cleanup", promptedModelChoice),
  };
}

function choices<Choice>(
  value: unknown,
  path: string,
  parse: (value: unknown, path: string) => Choice,
): Choices<Choice> {
  const fields = fieldsOf(value, path, ["default", "reserve"]);
  return {
    default: parse(fields.default, `${path}.default`),
    reserve: parse(fields.reserve, `${path}.reserve`),
  };
}

/** Of the transcription. */
function modelChoice(value: unknown, path: string): ModelChoice {
  const fields = fieldsOf(value, path, ["model", "parameters"]);
  return {
    model: text(fields.model, `${path}.model`),
    parameters: parameters(
      fields.parameters,
      `${path}.parameters`,
      OF_TRANSCRIPTION,
    ),
  };
}

function promptedModelChoice(
  value: unknown,
  path: string,
): PromptedModelChoice {
  const fields = fieldsOf(value, path, ["model", "prompt", "parameters"]);
  return {
    model: text(fields.model, `${path}.model`),
    prompt: text(fields.prompt, `${path}.prompt`),
    parameters: parameters(fields.parameters, `${path}.parameters`, OF_CLEANUP),
  };
}

function parameters(
  value: unknown,
  path: string,
  allowed: ParameterName[],
): ModelParameters {
  const fields = objectAt(value, path);
  for (const [name, parameter] of Object.entries(fields)) {
    const at = `${path}.${name}`;
    const known = allowed.find((each) => each === name);
    if (known === undefined) {
      throw new InvalidModelsError(`${at} is not an allowed parameter`);
    }
    const type = PARAMETER_TYPES[known];
    if (typeof parameter !== type) {
      throw new InvalidModelsError(`${at} is not a ${type}`);
    }
    if (type === "string") text(parameter, at);
  }
  return fields;
}

/** The object, if it has these fields. The callers drop any other. */
function fieldsOf<Name extends string>(
  value: unknown,
  path: string,
  names: Name[],
): Record<Name, unknown> {
  const object = objectAt(value, path);
  for (const name of names) {
    if (!Object.hasOwn(object, name)) {
      throw new InvalidModelsError(`${path}.${name} is missing`);
    }
  }
  return object;
}

function objectAt(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidModelsError(`${path} is not an object`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new InvalidModelsError(`${path} is not a text`);
  }
  if (/:\/\/|\bwww\./i.test(value)) {
    throw new InvalidModelsError(`${path} has an address`);
  }
  return value;
}

/** The copy of the file of the repository that comes with the app. */
export const EMBEDDED_MODELS = parseModels(embedded);

/** Tells this copy from the one of another version of the app. */
export const EMBEDDED_FINGERPRINT = fingerprint(
  JSON.stringify(EMBEDDED_MODELS),
);

/** FNV-1a. The core has no crypto, and nobody gains from a collision. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
