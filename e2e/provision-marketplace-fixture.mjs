import { generateKeyPairSync } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { signPackage } from "../scripts/marketplace-package.mjs";
const directory = path.resolve(process.argv[2] || "/tmp/ovf-marketplace-qa");
await mkdir(path.join(directory, "packages"), { recursive: true, mode: 0o700 });
const keys = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const payload = { format_version: 1, publisher_id: "qa_publisher", app: { id: "qa_market_notes", label: "QA Signed Notes", version: 1, description: "Isolated QA package", dependencies: [], doctypes: [{ name: "Note", label: "QA Package Note", version: 1, title_field: "title", fields: [{ name: "title", label: "Tiêu đề", field_type: "text", required: true, in_list_view: true }] }] }, license: "Apache-2.0", homepage: "", capabilities: ["metadata"], plugins: [], previous_digest: null, requires_subscription: false };
const result = signPackage(payload, keys.privateKey);
await writeFile(path.join(directory, "packages", "qa-notes-1.ovpkg.json"), JSON.stringify(result.envelope), { mode: 0o600 });
await writeFile(path.join(directory, "trust.json"), JSON.stringify([{ id: "qa_publisher", public_key_pem: keys.publicKey, capabilities: ["metadata"] }]), { mode: 0o600 });
// Private signing material is discarded; this fixture has no production trust authority.
console.log("OVF_MARKETPLACE_DIR=" + path.join(directory, "packages"));
console.log("OVF_MARKETPLACE_TRUST_FILE=" + path.join(directory, "trust.json"));
console.log("OVF_E2E_MARKETPLACE_APP=qa_market_notes");
