import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { signPackage, verifyPackage } from "../../../scripts/marketplace-package.mjs";
test("operator tooling signs exact package bytes and rejects changed content or publisher", () => {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const payload = { format_version: 1, publisher_id: "test_publisher", app: { id: "test_app", version: 1 }, capabilities: ["metadata"] };
  const signed = signPackage(payload, keys.privateKey);
  const verified = verifyPackage(signed.envelope, keys.publicKey, "test_publisher");
  assert.deepEqual(verified.payload, payload); assert.equal(verified.digest, signed.digest);
  assert.throws(() => verifyPackage({ ...signed.envelope, payload_base64: Buffer.from(JSON.stringify({ ...payload, capabilities: ["network"] })).toString("base64") }, keys.publicKey, "test_publisher"));
  assert.throws(() => verifyPackage({ ...signed.envelope, publisher_id: "other" }, keys.publicKey, "other"));
});
