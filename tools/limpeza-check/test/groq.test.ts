import type { HttpRequest } from "@openmic/core";
import { expect, test } from "vitest";
import { GroqHttp } from "../src/groq.ts";
import { apiKey, fakeGroq, limited, type Answer } from "./fakes.ts";

const API = "https://api.groq.com/openai/v1";

const limpeza = (model = "a/model"): HttpRequest => ({
  method: "POST",
  url: `${API}/chat/completions`,
  timeoutMs: 3000,
  body: { type: "json", value: { model } },
});

const transcription: HttpRequest = {
  method: "POST",
  url: `${API}/audio/transcriptions`,
  timeoutMs: 15000,
  body: {
    type: "multipart",
    parts: [
      { name: "model", value: "whisper" },
      { name: "file", fileRef: "curto.m4a" },
    ],
  },
};

function groq(answer: Answer) {
  const fake = fakeGroq(answer, () => 100);
  return { ...fake, http: new GroqHttp(fake.options) };
}

const ok = () => Response.json({ text: "oi" }, { headers: { "X-Id": "1" } });

test("sends what the core asks for, with the key and without redirects", async () => {
  const { http, calls } = groq(ok);

  const result = await http.send(limpeza());
  await http.send(transcription);

  expect(result).toMatchObject({
    type: "response",
    status: 200,
    headers: { "x-id": "1" },
    body: '{"text":"oi"}',
  });
  expect(calls).toMatchObject([
    {
      url: `${API}/chat/completions`,
      authorization: `Bearer ${apiKey}`,
      redirect: "manual",
      body: { model: "a/model" },
    },
    { url: `${API}/audio/transcriptions`, body: { model: "whisper" } },
  ]);
  const file = calls[1]?.body["file"] as { name: string; size: number };
  expect([file.name, file.size]).toEqual(["curto.m4a", 3]);
});

test("refuses to send anything outside Groq", async () => {
  const { http, calls } = groq(ok);
  await expect(
    http.send({ ...limpeza(), url: "https://api.groq.com.evil.test/x" }),
  ).rejects.toThrow("Groq");
  expect(calls).toEqual([]);
});

test("the time of a request leaves out the waits for the rate limit", async () => {
  let answers = 0;
  const { http, waits } = groq(() => (++answers < 3 ? limited("7") : ok()));

  expect(await http.send(limpeza())).toMatchObject({ status: 200 });

  expect(waits).toEqual([7000, 7000]);
  expect(http.exchanges).toEqual([
    {
      step: "cleanup",
      model: "a/model",
      outcome: "HTTP 200",
      ms: 100,
      tries: 3,
    },
  ]);
  expect(http.requests).toBe(3);
});

test("gives up after four tries", async () => {
  const { http } = groq(() => limited("1"));
  expect(await http.send(limpeza())).toMatchObject({ status: 429 });
  expect(http.requests).toBe(4);
});

test("says when a request is too large for the limit, without the message of Groq", async () => {
  const message =
    "Request too large for model `a/model` in organization `org_abc123` on output tokens per minute (OTPM): Limit 1000, Requested 1405.";
  const { http } = groq(() =>
    Response.json({ error: { message } }, { status: 429 }),
  );

  await http.send(limpeza());

  expect(http.requests).toBe(1);
  expect(http.exchanges[0]?.outcome).toBe("HTTP 429, request too large");
});

test("a model without quota for long is not asked again, and the others are", async () => {
  const { http, waits } = groq(({ body }) =>
    body["model"] === "a/model" ? limited("3600") : ok(),
  );

  await http.send(limpeza());
  expect(await http.send(limpeza())).toMatchObject({ status: 429 });
  expect(await http.send(limpeza("b/model"))).toMatchObject({ status: 200 });

  expect(waits).toEqual([]);
  expect(http.requests).toBe(2);
  expect(http.exchanges.map(({ outcome }) => outcome)).toEqual([
    "HTTP 429",
    "HTTP 429",
    "HTTP 200",
  ]);
});

test("transcriptions stay under 10 a minute, and the Limpeza does not wait", async () => {
  const { http, startedAt } = groq(ok);

  for (let i = 0; i < 11; i++) await http.send(transcription);
  const [first = 0] = startedAt;
  const last = startedAt[10] ?? 0;
  expect(last - first).toBeGreaterThan(60_000);

  const before = startedAt.length;
  await http.send(limpeza());
  await http.send(limpeza());
  expect((startedAt[before + 1] ?? 0) - (startedAt[before] ?? 0)).toBe(100);
});

test("a timeout and a network failure are results, not rejections", async () => {
  const timeout = groq(() => new DOMException("late", "TimeoutError"));
  const offline = groq(() => new TypeError("offline"));

  expect(await timeout.http.send(limpeza())).toEqual({ type: "timeout" });
  expect(await offline.http.send(limpeza())).toEqual({ type: "network-error" });
  expect(timeout.http.exchanges[0]?.outcome).toBe("timeout");
  expect(offline.http.exchanges[0]?.outcome).toBe("network error");
});

test("remembers that Groq refused the key", async () => {
  const { http } = groq(() => Response.json({}, { status: 401 }));
  expect(http.keyRefused).toBe(false);
  await http.send(limpeza());
  expect(http.keyRefused).toBe(true);
});

test("the log never has the key or the organization, even cut in the middle", async () => {
  const cut = groq(
    () => new Response("x".repeat(496) + apiKey, { status: 500 }),
  );
  await cut.http.send(limpeza());
  const invalid = groq(() => new TypeError(`"Bearer ${apiKey}" is invalid`));
  await invalid.http.send(limpeza());
  const org = groq(() => limited("3600"));
  await org.http.send(limpeza());

  const log = [...cut.log, ...invalid.log, ...org.log].join("\n");
  expect(log).toContain("xxxx");
  expect(log).toContain("[redacted]");
  expect(log).not.toMatch(/xtest|test-key|org_abc/);
});
