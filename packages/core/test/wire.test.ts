import { describe, expect, test } from "vitest";
import {
  createCore,
  type HttpError,
  type HttpRequest,
  type HttpResult,
  type KeyState,
} from "../src/index";
import httpError from "../wire/http-error.json";
import httpRequest from "../wire/http-request.json";
import httpResult from "../wire/http-result.json";

// The files in `wire/` have what crosses between the core and its HTTP adapter.
// The Rust tests of the Windows app read them too. The annotations below only
// compile if the entries are exactly the variants.
type Exactly<Variant extends string, File> = Record<Variant, unknown> &
  Record<Exclude<keyof File, Variant>, never>;
const results: Exactly<HttpResult["type"], typeof httpResult> = httpResult;
const errors: Exactly<HttpError, typeof httpError> = httpError;

/** What the core makes of an answer of the adapter. */
function validateKey(send: (request: HttpRequest) => Promise<HttpResult>) {
  return createCore({ http: { send } }).validateKey();
}

describe("what crosses to the HTTP adapter", () => {
  test("the adapters are tested with requests of the core", async () => {
    const sent: HttpRequest[] = [];
    await validateKey((request) => {
      sent.push(request);
      return Promise.resolve({ type: "timeout" });
    });
    expect(sent).toHaveLength(1);
    // The core sends no headers yet. This one is only held to the type.
    const getWithHeaders: HttpRequest = {
      method: "GET",
      url: "https://api.groq.com/openai/v1/models",
      timeoutMs: 10_000,
      headers: { accept: "application/json" },
    };
    expect({ get: sent[0], getWithHeaders }).toEqual(httpRequest);
  });

  test.each(Object.entries(results))(
    "the core understands the result %s",
    async (_, result) => {
      const known: KeyState["type"][] = [
        "missing",
        "no-connection",
        "unverified",
      ];
      const state = await validateKey(() =>
        Promise.resolve(result as HttpResult),
      );
      expect(known).toContain(state.type);
    },
  );

  test.each(Object.entries(errors))(
    "the error %s is not taken for an answer about the key",
    async (variant, error) => {
      expect(error).toBe(variant);
      await expect(
        validateKey(() => {
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Rust rejects with a string.
          return Promise.reject(error);
        }),
      ).rejects.toBe(error);
    },
  );
});
