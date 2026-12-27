import { parseArgs } from "node:util";

export const usage = `Usage: node tools/limpeza-check/src/main.ts [folder] [options]

The key comes from GROQ_API_KEY. The folder of the audios may also come from
LIMPEZA_CHECK_AUDIOS. The cases without an audio in it are skipped.

  --models <file>  Another file in the format of models.v1.json.
  --case <id>      Run only this case. Repeat it for each one.
  --list           Only show the audio that each case found and how long it is,
                   and the files without a case. Groq is not called.`;

export interface CommandLine {
  /** The folder of the audios. */
  audios: string | null;
  /** Null for the file of the repository. */
  models: string | null;
  /** Empty for all. */
  cases: string[];
  list: boolean;
}

export function parseCommandLine(
  args: string[],
  env: Record<string, string | undefined>,
): CommandLine {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      models: { type: "string" },
      case: { type: "string", multiple: true, default: [] },
      list: { type: "boolean", default: false },
    },
  });
  if (positionals.length > 1) throw new Error("Give one folder of audios");
  return {
    audios: positionals[0] ?? (env["LIMPEZA_CHECK_AUDIOS"] || null),
    models: values.models ?? null,
    cases: values.case,
    list: values.list,
  };
}
