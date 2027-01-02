import {
  createHash,
  createPublicKey,
  verify,
  type KeyObject,
} from "node:crypto";

/**
 * Checks a signature as the updater of Tauri does, with the public key in its
 * configuration, and gives the trusted comment, which the signature covers. Both
 * texts are as Tauri writes them: a minisign file in base64.
 * https://jedisct1.github.io/minisign/#signature-format
 */
export function verifySignature(
  data: Uint8Array,
  signatureFile: string,
  publicKeyFile: string,
): string {
  const key = Buffer.from(linesOf(publicKeyFile)[1] ?? "", "base64");
  const [, signatureLine = "", commentLine = "", globalLine = ""] =
    linesOf(signatureFile);
  const signature = Buffer.from(signatureLine, "base64");
  if (key.length !== 42 || signature.length !== 74) {
    throw new Error("The signature or the public key is not one of minisign.");
  }
  // The algorithm, then the number of the key.
  if (signature.toString("latin1", 0, 2) !== "ED") {
    throw new Error("The signature is not of the hash of the file.");
  }
  if (!signature.subarray(2, 10).equals(key.subarray(2, 10))) {
    throw new Error("The signature is of another key than the public one.");
  }
  const publicKey = ed25519(key.subarray(10));
  const hash = createHash("blake2b512").update(data).digest();
  if (!verify(null, hash, publicKey, signature.subarray(10))) {
    throw new Error("The signature is not of this file.");
  }
  const comment = commentLine.replace(/^trusted comment: /, "");
  const signed = Buffer.concat([signature.subarray(10), Buffer.from(comment)]);
  if (!verify(null, signed, publicKey, Buffer.from(globalLine, "base64"))) {
    throw new Error("The comment of the signature was changed.");
  }
  return comment;
}

const linesOf = (file: string) =>
  Buffer.from(file, "base64").toString("utf8").split(/\r?\n/);

function ed25519(raw: Buffer): KeyObject {
  // What comes before the 32 bytes of such a key in the format that Node reads.
  const prefix = Buffer.from("302a300506032b6570032100", "hex");
  return createPublicKey({
    key: Buffer.concat([prefix, raw]),
    format: "der",
    type: "spki",
  });
}
