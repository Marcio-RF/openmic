import { parseArgs } from "node:util";
import { normalizeLanguage } from "./language.ts";

export const usage = `Usage: node tools/groq-risk/src/main.ts <folder> [options]

The key comes from GROQ_API_KEY. The folder may also come from GROQ_RISK_AUDIOS.

  --spoken <n>=<languages>  What is spoken in audio n, such as 1=pt or 3=pt+en.
                            Repeat it for each audio. Two languages mean mixed.
  --list                    Show the number of each audio and call nothing.
  --transcripts             Also show the transcribed text, on stderr only.`;

export interface CommandLine {
  folder: string;
  /** Languages by audio number. */
  spoken: Map<number, string[]>;
  list: boolean;
  transcripts: boolean;
}

export function parseCommandLine(
  args: string[],
  env: Record<string, string | undefined>,
): CommandLine {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      spoken: { type: "string", multiple: true, default: [] },
      list: { type: "boolean", default: false },
      transcripts: { type: "boolean", default: false },
    },
  });
  const folder = positionals[0] ?? env["GROQ_RISK_AUDIOS"];
  if (!folder || positionals.length > 1) {
    throw new Error("Give one folder of audios");
  }
  return {
    folder,
    spoken: new Map(values.spoken.map(parseSpoken)),
    list: values.list,
    transcripts: values.transcripts,
  };
}

function parseSpoken(value: string): [number, string[]] {
  const match = /^([1-9]\d*)=(.+)$/.exec(value);
  const languages = match?.[2]?.split("+").map(normalizeLanguage) ?? [];
  const known = languages.filter((language) => language !== null);
  if (known.length === 0 || known.length !== languages.length) {
    throw new Error(`Invalid --spoken "${value}": use 1=pt or 3=pt+en`);
  }
  return [Number(match?.[1]), known];
}
