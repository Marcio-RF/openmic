/**
 * The `versionCode` of Android for a version of the project, such as 1002003 for
 * 1.2.3. Android only installs an update with a higher one, so each part has room
 * for 999, and this refuses what would not grow. Never change the formula after a
 * release, unless every result gets higher.
 */
export function versionCode(version: string): number {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (!match) {
    throw new Error(`"${version}" is not a version, such as 0.1.0.`);
  }
  const [major = 0, minor = 0, patch = 0] = match.slice(1).map(Number);
  // The last one is the highest `versionCode` that stores accept.
  if (minor > 999 || patch > 999 || major >= 2100) {
    throw new Error(
      `${version} has no versionCode: it goes up to 2099.999.999.`,
    );
  }
  const code = major * 1_000_000 + minor * 1_000 + patch;
  if (code === 0) throw new Error("Android has no versionCode for 0.0.0.");
  return code;
}
