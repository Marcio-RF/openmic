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
// compile if no variant is missing; the tests find those that are unknown.
const results: Record<HttpResult["type"], unknown> = httpResult;
const errors: Record<HttpError, string> = httpError;

/** What the core makes of an answer of the adapter. */
function validateKey(send: (request: HttpRequest) => Promise<HttpResult>) {
  return createCore({ http: { send } }).validateKey();
}

describe("what crosses to the HTTP adapter", () => {
  test("the core sends the request that the adapters are tested with", async () => {
    const sent: HttpRequest[] = [];
    await validateKey((request) => {
      sent.push(request);
      return Promise.resolve({ type: "timeout" });
    });
    expect(sent).toEqual([httpRequest.get]);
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
