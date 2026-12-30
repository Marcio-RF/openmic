import { expect, test } from "vitest";
import { createCore, WHISPER_LANGUAGES } from "../src/index";
import { FakeClock, FakeHttp, FakeStorage, FakeSystem } from "./fakes";

/** `LANGUAGES` of `whisper/tokenizer.py`, in the repository openai/whisper. */
const OF_WHISPER = (
  "en=english, zh=chinese, de=german, es=spanish, ru=russian, ko=korean, " +
  "fr=french, ja=japanese, pt=portuguese, tr=turkish, pl=polish, " +
  "ca=catalan, nl=dutch, ar=arabic, sv=swedish, it=italian, id=indonesian, " +
  "hi=hindi, fi=finnish, vi=vietnamese, he=hebrew, uk=ukrainian, el=greek, " +
  "ms=malay, cs=czech, ro=romanian, da=danish, hu=hungarian, ta=tamil, " +
  "no=norwegian, th=thai, ur=urdu, hr=croatian, bg=bulgarian, " +
  "lt=lithuanian, la=latin, mi=maori, ml=malayalam, cy=welsh, sk=slovak, " +
  "te=telugu, fa=persian, lv=latvian, bn=bengali, sr=serbian, " +
  "az=azerbaijani, sl=slovenian, kn=kannada, et=estonian, mk=macedonian, " +
  "br=breton, eu=basque, is=icelandic, hy=armenian, ne=nepali, " +
  "mn=mongolian, bs=bosnian, kk=kazakh, sq=albanian, sw=swahili, " +
  "gl=galician, mr=marathi, pa=punjabi, si=sinhala, km=khmer, sn=shona, " +
  "yo=yoruba, so=somali, af=afrikaans, oc=occitan, ka=georgian, " +
  "be=belarusian, tg=tajik, sd=sindhi, gu=gujarati, am=amharic, " +
  "yi=yiddish, lo=lao, uz=uzbek, fo=faroese, ht=haitian creole, ps=pashto, " +
  "tk=turkmen, nn=nynorsk, mt=maltese, sa=sanskrit, lb=luxembourgish, " +
  "my=myanmar, bo=tibetan, tl=tagalog, mg=malagasy, as=assamese, tt=tatar, " +
  "haw=hawaiian, ln=lingala, ha=hausa, ba=bashkir, jw=javanese, " +
  "su=sundanese, yue=cantonese"
)
  .split(", ")
  .map((language) => language.split("=") as [code: string, name: string]);

/** The language of a Ditado in which Groq detects this one. */
async function languageOf(code: string, detected: unknown) {
  const clock = new FakeClock("2026-01-02T03:04:05.000Z");
  const body = { text: "", language: detected as string };
  const core = createCore({
    http: new FakeHttp(
      [{ type: "response", status: 200, headers: {}, body }],
      clock,
    ),
    storage: new FakeStorage({}),
    clock,
    system: new FakeSystem("pt-BR"),
  });
  const main = code === "en" ? "pt" : "en";
  await core.changeSettings({ languages: [main, code] });
  const result = await core.processDictation({
    audioRef: "recording-7",
    durationMs: 4200,
  });
  return result.type === "text" ? result.language : result.type;
}

test("the user can declare the languages of Whisper", () => {
  expect([...WHISPER_LANGUAGES].sort()).toEqual(
    OF_WHISPER.map(([code]) => code).sort(),
  );
});

test.each(OF_WHISPER)(
  "%s is recognised when Groq detects %s",
  async (code, name) => {
    expect(await languageOf(code, name)).toBe(code);
  },
);

test.each(["PT", " Portuguese "])("Groq may say %j", async (detected) => {
  expect(await languageOf("pt", detected)).toBe("pt");
});

test.each([null, 7, "", "klingon", "constructor"])(
  "%j is not a language, so the main one is used",
  async (detected) => {
    expect(await languageOf("pt", detected)).toBe("en");
  },
);
