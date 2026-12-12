#!/usr/bin/env node
import { createHash, createPrivateKey, createPublicKey, sign, verify, constants } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
export function signPackage(payload, privatePem) {
  if (payload.format_version !== 1 || typeof payload.publisher_id !== "string" || !payload.publisher_id.trim()) throw new Error("format_version=1 and publisher_id are required");
  const key = createPrivateKey(privatePem);
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 2048) throw new Error("RSA key must contain at least 2048 bits");
  const bytes = Buffer.from(JSON.stringify(payload));
  const signature = sign("sha256", bytes, { key, padding: constants.RSA_PKCS1_PADDING });
  const envelope = { publisher_id: payload.publisher_id, payload_base64: bytes.toString("base64"), signature_base64: signature.toString("base64") };
  return { envelope, digest: createHash("sha256").update(bytes).digest("hex") };
}
export function verifyPackage(envelope, publicPem, publisher) {
  const bytes = Buffer.from(envelope.payload_base64 || "", "base64");
  const key = createPublicKey(publicPem);
  if (envelope.publisher_id !== publisher || key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 2048 ||
      !verify("sha256", bytes, { key, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(envelope.signature_base64 || "", "base64"))) throw new Error("Package signature/publisher verification failed");
  const payload = JSON.parse(bytes.toString("utf8"));
  if (payload.publisher_id !== publisher) throw new Error("Publisher identity is not part of the signed payload");
  return { payload, digest: createHash("sha256").update(bytes).digest("hex") };
}
async function main() {
  const [action, ...argv] = process.argv.slice(2);
  const options = Object.fromEntries(Array.from({ length: Math.ceil(argv.length / 2) }, (_, i) => [argv[i * 2], argv[i * 2 + 1]]));
  if (action === "sign" && options["--payload"] && options["--key"] && options["--out"]) {
    const payload = JSON.parse(await readFile(options["--payload"], "utf8"));
    const result = signPackage(payload, await readFile(options["--key"], "utf8"));
    await writeFile(options["--out"], JSON.stringify(result.envelope, null, 2) + "\n", { mode: 0o644, flag: "wx" });
    console.log(JSON.stringify({ app_id: payload.app?.id, version: payload.app?.version, payload_sha256: result.digest, output: options["--out"] }));
  } else if (action === "verify" && options["--package"] && options["--public-key"] && options["--publisher"]) {
    const result = verifyPackage(JSON.parse(await readFile(options["--package"], "utf8")), await readFile(options["--public-key"], "utf8"), options["--publisher"]);
    console.log(JSON.stringify({ app_id: result.payload.app?.id, version: result.payload.app?.version, publisher_id: result.payload.publisher_id, payload_sha256: result.digest }));
  } else {
    throw new Error("Usage: marketplace-package.mjs sign --payload payload.json --key private.pem --out app.ovpkg.json | verify --package app.ovpkg.json --public-key public.pem --publisher publisher_id");
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
