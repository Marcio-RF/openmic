export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** Whether it is an object, whose fields may be missing, and not a list. */
export function isJsonObject(
  value: JsonValue | undefined,
): value is Partial<Record<string, JsonValue>> & JsonValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
