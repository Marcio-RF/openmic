export const REPOSITORY = "Marcio-RF/openmic";

/**
 * The file that the installed apps read to know of a new version. Tauri's updater
 * reads `version` and `platforms`, and refuses the whole file if something in
 * `platforms` has no signature: that is why Android is outside it.
 * https://v2.tauri.app/plugin/updater/#static-json-file
 */
export function latestJson(
  version: string,
  files: { installer: string; apk: string },
  signature: string,
): string {
  const url = (file: string) =>
    `https://github.com/${REPOSITORY}/releases/download/v${version}/${file}`;
  const content = {
    version,
    platforms: { "windows-x86_64": { signature, url: url(files.installer) } },
    android: { url: url(files.apk) },
  };
  return `${JSON.stringify(content, null, 2)}\n`;
}
