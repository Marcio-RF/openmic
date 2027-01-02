import { X509Certificate } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Interrupted, runOrStop, type Machine } from "./machine.ts";
import { verifySignature } from "./minisign.ts";
import { apksigner, type Tools } from "./tools.ts";

export interface Keys {
  /** Of the APK. */
  android: string;
  /** Of the updater of Tauri. */
  updater: string;
  updaterPublic: string;
}

export function findKeys(folder: string): Keys {
  const keys = {
    android: join(folder, "openmic-release.jks"),
    updater: join(folder, "openmic-updater.key"),
    updaterPublic: join(folder, "openmic-updater.key.pub"),
  };
  const missing = Object.values(keys).filter((file) => !existsSync(file));
  if (missing.length > 0) {
    throw new Error(
      `These keys are missing: ${missing.join(", ")}. --keys says which folder has them.`,
    );
  }
  return keys;
}

/**
 * Signs with both keys, which are never read here. The two tools have the terminal
 * and ask for the password themselves, so no code of ours ever has it: it is not in
 * an argument, in the environment nor in a file.
 */
export class Signer {
  private readonly machine: Machine;
  private readonly tools: Tools;
  private readonly keys: Keys;
  private readonly version: string;

  constructor(machine: Machine, tools: Tools, keys: Keys, version: string) {
    this.machine = machine;
    this.tools = tools;
    this.keys = keys;
    this.version = version;
  }

  /**
   * Signs two small files, so that a wrong password is known before the builds.
   * Gives the SHA-256 of the certificate that the APK must have.
   */
  tryKeys(): string {
    const folder = mkdtempSync(join(tmpdir(), "openmic-release-"));
    try {
      const file = join(folder, "probe.txt");
      writeFileSync(file, "probe");
      this.signForUpdater(file);

      const empty = join(folder, "empty.zip");
      const signed = join(folder, "signed.zip");
      // The end of an archive that has nothing before it.
      writeFileSync(empty, Buffer.from("504b0506".padEnd(44, "0"), "hex"));
      // Without a manifest, it has to be told for which Android it is. The v1
      // signature is the one that keytool reads.
      this.signApk(empty, signed, [
        "--min-sdk-version",
        "26",
        "--v1-signing-enabled",
        "true",
      ]);
      return this.certificateOf(signed);
    } finally {
      rmSync(folder, { recursive: true });
    }
  }

  /** Writes the signature beside the file, with `.sig`, and gives it. */
  signForUpdater(file: string): string {
    return this.withPassword("the key of the updater", () => {
      runOrStop(
        this.machine,
        {
          command: process.execPath,
          args: [
            this.tools.tauri,
            "signer",
            "sign",
            "-f",
            this.keys.updater,
            "--app-version",
            this.version,
            file,
          ],
          terminal: true,
        },
        "The updater signature failed.",
      );
      const signature = readFileSync(`${file}.sig`, "utf8").trim();
      const comment = verifySignature(
        readFileSync(file),
        signature,
        readFileSync(this.keys.updaterPublic, "utf8"),
      );
      if (!comment.split("\t").includes(`version:${this.version}`)) {
        throw new Error(`The signature is not of ${this.version}: ${comment}`);
      }
      return signature;
    });
  }

  signApk(from: string, to: string, options: string[]): void {
    this.withPassword("the keystore of Android", () => {
      runOrStop(
        this.machine,
        {
          ...apksigner(this.tools, [
            "sign",
            "--ks",
            this.keys.android,
            "--v4-signing-enabled",
            "false",
            ...options,
            "--out",
            to,
            from,
          ]),
          terminal: true,
        },
        "The signature of the APK failed.",
      );
    });
  }

  private certificateOf(signed: string): string {
    const pem = runOrStop(
      this.machine,
      {
        command: this.tools.keytool,
        args: ["-printcert", "-rfc", "-jarfile", signed],
      },
      "Could not read the certificate of the keystore.",
    );
    // The rest of the output is in the language of the system.
    const [first] =
      /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(
        pem,
      ) ?? [];
    if (first === undefined)
      throw new Error("The keystore has no certificate.");
    const { subject, validTo, fingerprint256 } = new X509Certificate(first);
    if (/CN=Android Debug\b/i.test(subject)) {
      throw new Error(
        "The keystore has the debug key, and not one to release.",
      );
    }
    this.machine.log(
      `The certificate of the APK: ${fingerprint256}, valid to ${validTo}.`,
    );
    return fingerprint256.replaceAll(":", "").toLowerCase();
  }

  /** A mistake in a password must not cost the builds. */
  private withPassword<T>(what: string, sign: () => T): T {
    for (let triesLeft = 2; ; triesLeft--) {
      this.machine.log(`\nType the password of ${what} (it does not show):`);
      try {
        return sign();
      } catch (error) {
        if (error instanceof Interrupted || triesLeft === 0) throw error;
        this.machine.log(`${(error as Error).message} Try again.`);
      }
    }
  }
}
