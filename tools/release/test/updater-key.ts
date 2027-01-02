import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";

/** A key as the one of Tauri's updater, made for a test. */
export class UpdaterKey {
  readonly publicFile: string;
  private readonly secret: KeyObject;
  private readonly number = randomBytes(8);

  constructor() {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    this.secret = privateKey;
    const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
    const line = Buffer.concat([Buffer.from("Ed"), this.number, raw]);
    this.publicFile = base64(
      `untrusted comment: a test\n${line.toString("base64")}\n`,
    );
  }

  sign(data: Uint8Array, comment: string): string {
    const hash = createHash("blake2b512").update(data).digest();
    const signature = sign(null, hash, this.secret);
    const line = Buffer.concat([Buffer.from("ED"), this.number, signature]);
    const all = sign(
      null,
      Buffer.concat([signature, Buffer.from(comment)]),
      this.secret,
    );
    return base64(
      `untrusted comment: a test\n${line.toString("base64")}\ntrusted comment: ${comment}\n${all.toString("base64")}\n`,
    );
  }
}

const base64 = (text: string) => Buffer.from(text).toString("base64");
