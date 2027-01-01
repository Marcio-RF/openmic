/** `am_crash: [3121,0,<process>,…` and `am_anr  : [0,3121,<process>,…`. */
const CRASH = /\bam_(?:crash|anr)\s*: \[\d+,\d+,([^,\]]+)/;

/** Whether the line says that the app stopped responding, which a busy machine may also cause. */
export const isNoResponse = (line: string) => /\bam_anr\s*:/.test(line);

/**
 * The lines of the events log that say that the app crashed or stopped
 * responding, among those that the log did not have before.
 *
 * Each line has its time and process, so an old one is told by itself. The clock
 * of an emulator may jump as it starts, and the log stays as it is for others.
 */
export function newCrashes(before: string, after: string, app: string) {
  const old = new Set(before.split(/\r?\n/));
  return after.split(/\r?\n/).filter((line) => {
    const process = CRASH.exec(line)?.[1];
    return process?.split(":")[0] === app && !old.has(line);
  });
}
