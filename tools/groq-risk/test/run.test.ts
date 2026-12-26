import { expect, test } from "vitest";
import { runRiskCheck, type Audio } from "../src/run.ts";

const apiKey = "test-key";
const TURBO = "whisper-large-v3-turbo";
const V3 = "whisper-large-v3";

interface Call {
  url: string;
  authorization: string | null;
  model: string;
  prompt: string | null;
  language: string | null;
  responseFormat: string;
  fileName: string;
}

type Answer = (call: Call) => Response | Error;

function transcription(language: string | undefined, text = "private speech") {
  return Response.json({ language, text });
}

/** Runs the check against a fake Groq. The quota probe is told apart by its file. */
async function run(
  answer: Answer,
  audios: Audio[] = [audio(1)],
  probe: Answer = () => transcription("english"),
) {
  const calls: Call[] = [];
  const waits: number[] = [];
  const log: string[] = [];
  const fakeFetch = (url: string, init: RequestInit) => {
    const form = init.body as FormData;
    const text = (name: string) => form.get(name) as string | null;
    const call: Call = {
      url,
      authorization: new Headers(init.headers).get("authorization"),
      model: text("model") ?? "",
      prompt: text("prompt"),
      language: text("language"),
      responseFormat: text("response_format") ?? "",
      fileName: (form.get("file") as unknown as { name: string }).name,
    };
    calls.push(call);
    const result = (call.fileName === "probe.wav" ? probe : answer)(call);
    return result instanceof Error
      ? Promise.reject(result)
      : Promise.resolve(result);
  };
  const report = await runRiskCheck(audios, {
    apiKey,
    fetch: fakeFetch,
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    log: (line) => log.push(line),
    transcripts: false,
  });
  return {
    report,
    waits,
    log: log.join("\n"),
    probes: calls.filter((call) => call.fileName === "probe.wav"),
    calls: calls.filter((call) => call.fileName !== "probe.wav"),
  };
}

function audio(number: number, spoken: string[] = []): Audio {
  return {
    number,
    extension: ".m4a",
    spoken,
    read: () => Promise.resolve(new Uint8Array([1, 2, 3])),
  };
}

test("compares prompts on the turbo model only, never sending a language or the file's own name", async () => {
  const { calls } = await run(() => transcription("Portuguese"));

  expect(calls.map((call) => [call.model, call.prompt !== null])).toEqual([
    [TURBO, false],
    [TURBO, true],
    [TURBO, true],
    [V3, false],
  ]);
  for (const call of calls) {
    expect(call).toMatchObject({
      url: "https://api.groq.com/openai/v1/audio/transcriptions",
      authorization: "Bearer test-key",
      language: null,
      responseFormat: "verbose_json",
      fileName: "audio-1.m4a",
    });
  }
});

test("the prompt's Termos are in another language than the detected one", async () => {
  const portuguese = await run(() => transcription("Portuguese"));
  const english = await run(() => transcription("English"));

  expect(portuguese.report.detections[0]?.comparison?.otherLanguage).toBe(
    "english",
  );
  expect(portuguese.calls[1]?.prompt).toContain("deadline");
  expect(english.report.detections[0]?.comparison?.otherLanguage).toBe(
    "portuguese",
  );
  expect(english.calls[1]?.prompt).toContain("orçamento");
});

test("the control's Termos are in the detected language", async () => {
  const portuguese = await run(() => transcription("Portuguese"));
  const english = await run(() => transcription("English"));

  expect(portuguese.calls[2]?.prompt).toContain("orçamento");
  expect(english.calls[2]?.prompt).toContain("deadline");
});

test("a detected language without Termos of its own has no control", async () => {
  const { report, calls } = await run(({ prompt }) =>
    transcription(prompt === null ? "Spanish" : "English"),
  );

  expect(calls).toHaveLength(3);
  expect(report.detections[0]?.comparison).toMatchObject({
    withOwnLanguage: null,
    effect: "changed without control",
  });
});

test("tells a change caused by the Termos' language from one caused by any prompt", async () => {
  const byLanguage = await run(({ prompt }) =>
    transcription(prompt?.includes("deadline") ? "English" : "Portuguese"),
  );
  const byAnyPrompt = await run(({ prompt }) =>
    transcription(prompt === null ? "Portuguese" : "English"),
  );

  expect(byLanguage.report.detections).toMatchObject([
    { audio: 1, model: TURBO, comparison: { effect: "other language only" } },
    { audio: 1, model: V3, comparison: null },
  ]);
  expect(byAnyPrompt.report.detections[0]?.comparison?.effect).toBe(
    "any prompt",
  );
});

test("when Groq returns no language there is nothing to compare, so no prompt is tried", async () => {
  const { report, calls } = await run(() => transcription(undefined));

  expect(calls).toHaveLength(2);
  expect(report.detections[0]).toMatchObject({
    withoutPrompt: { type: "ok", language: null },
    comparison: null,
  });
});

test("a failed request is reported by its status and code, and the others go on", async () => {
  const { report, log } = await run(({ model }) =>
    model === TURBO
      ? Response.json(
          { error: { code: "model_not_found", message: `no ${apiKey}` } },
          { status: 404 },
        )
      : transcription("English"),
  );

  expect(report.detections).toMatchObject([
    { withoutPrompt: { type: "failed", reason: "HTTP 404 model_not_found" } },
    { withoutPrompt: { type: "ok", language: "english" } },
  ]);
  expect(log).not.toContain(apiKey);
});

test("a key across the point where a long error is cut does not escape", async () => {
  const body = "x".repeat(496) + apiKey;
  const { log } = await run(() => new Response(body, { status: 500 }));

  expect(log).toContain("xxxx");
  expect(log).not.toContain("xtest");
});

test("a network error never shows the key", async () => {
  const { report, log } = await run(
    () => new TypeError(`"Bearer ${apiKey}" is an invalid header value`),
  );

  expect(report.detections[0]?.withoutPrompt).toEqual({
    type: "failed",
    reason: "network error",
  });
  expect(log).toContain("[redacted]");
  expect(log).not.toContain(apiKey);
});

test("stops at once when Groq refuses the key", async () => {
  const refused = () => Response.json({ error: {} }, { status: 401 });
  await expect(run(refused, [audio(1)], refused)).rejects.toThrow(
    "Groq refused the key",
  );
});

test("on 429 waits for retry-after and tries once more", async () => {
  let limited = true;
  const { report, waits } = await run(() => {
    if (!limited) return transcription("English");
    limited = false;
    return Response.json({}, { status: 429, headers: { "retry-after": "7" } });
  });

  expect(waits).toEqual([7000]);
  expect(report.detections[0]?.withoutPrompt.type).toBe("ok");
});

test("does not wait for a limit that takes long to lift", async () => {
  const { report, waits } = await run(() =>
    Response.json({}, { status: 429, headers: { "retry-after": "3600" } }),
  );

  expect(waits).toEqual([]);
  expect(report.detections[0]?.withoutPrompt).toEqual({
    type: "failed",
    reason: "HTTP 429",
  });
});

test("probes the quota with synthetic audio and reads the headers", async () => {
  const remaining = { [TURBO]: 2000, [V3]: 2000 };
  const { report, probes } = await run(
    () => transcription("English"),
    [audio(1)],
    ({ model }) =>
      Response.json(
        { text: "" },
        {
          headers: {
            "x-ratelimit-limit-requests": "2000",
            "x-ratelimit-remaining-requests": String(
              --remaining[model as keyof typeof remaining],
            ),
          },
        },
      ),
  );

  expect(probes.map((call) => call.model)).toEqual([
    TURBO,
    V3,
    V3,
    V3,
    V3,
    TURBO,
  ]);
  expect(report.quota.verdict).toBe("separate");
  expect(report.quota.readings[0]).toMatchObject({
    model: TURBO,
    limit: 2000,
    remaining: 1999,
  });
  expect(report.requests).toBe(10);
});

test("transcribed text stays out of the log unless asked for", async () => {
  const { log } = await run(() => transcription("English"));
  expect(log).not.toContain("private speech");
});
