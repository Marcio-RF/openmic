import { afterEach, beforeEach, expect, test } from "vitest";
import { startFakeGroq, type FakeGroq } from "../src/server.ts";

const KEY = "gsk_invented";
let groq: FakeGroq;
let lines: string[];

beforeEach(async () => {
  lines = [];
  groq = await startFakeGroq(0, (line) => lines.push(line));
});
afterEach(() => groq.close());

const at = (path: string) => `http://127.0.0.1:${String(groq.port)}${path}`;
const headers = { Authorization: `Bearer ${KEY}` };

function transcribe(audio = "audio") {
  const body = new FormData();
  body.set("model", "whisper-large-v3-turbo");
  body.set("file", new Blob([audio]), "audio.wav");
  return fetch(at("/openai/v1/audio/transcriptions"), {
    method: "POST",
    headers,
    body,
  });
}

function cleanUp() {
  return fetch(at("/openai/v1/chat/completions"), {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "hum" }] }),
  });
}

async function choose(query: string) {
  const response = await fetch(at(`/answer?${query}`));
  return { status: response.status, text: await response.text() };
}

test("only this computer reaches it", () => {
  expect(groq.address).toBe("127.0.0.1");
});

test("a Ditado gets a text, and the Limpeza a clean one", async () => {
  const heard = await transcribe();

  expect(heard.status).toBe(200);
  expect(await heard.json()).toEqual({
    text: "hum teste girassol número 1",
    language: "Portuguese",
    segments: [{ avg_logprob: -0.1 }],
  });
  expect(await (await cleanUp()).json()).toEqual({
    choices: [
      {
        message: { content: "Teste girassol número 1." },
        finish_reason: "stop",
      },
    ],
  });
});

test("each Ditado has its own number, to tell its text from the one before", async () => {
  await transcribe();

  expect(await (await transcribe()).json()).toMatchObject({
    text: "hum teste girassol número 2",
  });
});

test("the text can be chosen", async () => {
  await choose("type=text&text=Olá, girassol.");

  expect(await (await transcribe()).json()).toMatchObject({
    text: "Olá, girassol.",
  });
  expect(await (await cleanUp()).json()).toMatchObject({
    choices: [{ message: { content: "Olá, girassol." } }],
  });
});

test("a key is valid", async () => {
  expect((await fetch(at("/openai/v1/models"), { headers })).status).toBe(200);
});

test("as with Groq, a request without a key is refused", async () => {
  expect((await fetch(at("/openai/v1/models"))).status).toBe(401);
});

test("without speech, the text is empty", async () => {
  await choose("type=no-speech");

  const response = await transcribe();

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ text: "" });
});

test.each([
  ["401", 401, "invalid_api_key"],
  ["429", 429, "rate_limit_exceeded"],
  ["500", 500, "internal_server_error"],
])("the answer %s is for every request", async (type, status, code) => {
  await choose(`type=${type}`);

  for (const response of [
    await transcribe(),
    await cleanUp(),
    await fetch(at("/openai/v1/models"), { headers }),
  ]) {
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
  }
});

test("a 429 says when to try again, and the time can be chosen", async () => {
  await choose("type=429");
  expect((await transcribe()).headers.get("retry-after")).toBe("130");

  await choose("type=429&retry-after=20");
  expect((await transcribe()).headers.get("retry-after")).toBe("20");
});

test("a slow answer has the text, after the time that was chosen", async () => {
  await choose("type=slow&seconds=0.3");
  const askedAt = performance.now();

  const response = await transcribe();

  // The timers of Node can be a little early.
  expect(performance.now() - askedAt).toBeGreaterThan(280);
  expect(await response.json()).toMatchObject({
    text: "hum teste girassol número 1",
  });
});

test("the first answer can be chosen at the start", async () => {
  const other = await startFakeGroq(0, () => undefined, "type=500");
  try {
    const response = await fetch(
      `http://127.0.0.1:${String(other.port)}/openai/v1/models`,
      { headers },
    );
    expect(response.status).toBe(500);
  } finally {
    await other.close();
  }
});

test.each([
  "type=teapot",
  "",
  "type=429&retry-after=soon",
  "type=slow&seconds=x",
])("the choice '%s' is refused, and changes nothing", async (query) => {
  await choose("type=500");

  const { status, text } = await choose(query);

  expect(status).toBe(400);
  expect(text).toContain("text, no-speech, slow, 401, 429, 500");
  expect((await transcribe()).status).toBe(500);
});

test("an address that Groq does not have is not found", async () => {
  expect((await fetch(at("/other"), { headers })).status).toBe(404);
});

test("it says what arrived, and never the key or the audio", async () => {
  await transcribe("private speech");
  await fetch(at(`/openai/v1/models?${KEY}`), { headers });

  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(
    /^POST \/openai\/v1\/audio\/transcriptions, \d+ bytes: 200$/,
  );
  expect(lines[1]).toBe("GET /openai/v1/models, 0 bytes: 200");
});
