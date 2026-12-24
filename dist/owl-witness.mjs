// witness/owl-witness.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { webcrypto as crypto2 } from "node:crypto";

// shared/merkle.ts
var enc = new TextEncoder();
var hexToBytes = (h) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
var bytesToHex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
async function sha(...parts) {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const all = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", all));
}
async function nodeHash(l, r) {
  return bytesToHex(await sha(Uint8Array.of(1), hexToBytes(l), hexToBytes(r)));
}
var isPow2 = (n) => n > 0 && (n & n - 1) === 0;
async function verifyConsistency(m, n, oldRoot, newRoot, proof) {
  if (m > n) return false;
  if (m === n) return proof.length === 0 && oldRoot === newRoot;
  if (m === 0) return proof.length === 0;
  let path = [...proof];
  if (isPow2(m)) path = [oldRoot, ...path];
  if (!path.length) return false;
  let fn = m - 1, sn = n - 1;
  while ((fn & 1) === 1) {
    fn >>= 1;
    sn >>= 1;
  }
  let fr = path[0], sr = path[0];
  for (const c of path.slice(1)) {
    if (sn === 0) return false;
    if ((fn & 1) === 1 || fn === sn) {
      fr = await nodeHash(c, fr);
      sr = await nodeHash(c, sr);
      if ((fn & 1) === 0) while ((fn & 1) === 0 && fn !== 0) {
        fn >>= 1;
        sn >>= 1;
      }
    } else sr = await nodeHash(sr, c);
    fn >>= 1;
    sn >>= 1;
  }
  return sn === 0 && fr === oldRoot && sr === newRoot;
}
var sthMessage = (size, root, t) => enc.encode(`provenowl/owl-chain/v1
${size}
${root}
${t}
`);
var cosignMessage = (size, root) => enc.encode(`provenowl/owl-chain/cosign/v1
${size}
${root}
`);

// shared/cred.ts
var PO_KEYS = [
  { kid: "po-2026-1", alg: "Ed25519", x: "hNWMSEcsZCsSPxZw1C9IeOovbRXDs8Ee1dTV17wCmnE", from: "2026-11-27" }
];
function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s) {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "===".slice((t.length + 3) % 4));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

// witness/owl-witness.ts
var API = process.env.OWL_API ?? "https://asli-api.vjprakashpandey.workers.dev";
var KEY = "owl-witness-key.json";
var STATE = "owl-witness-state.json";
var id = process.argv[process.argv.indexOf("--id") + 1];
async function main() {
  if (!existsSync(KEY)) {
    const kp = await crypto2.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const pub = b64url(new Uint8Array(await crypto2.subtle.exportKey("raw", kp.publicKey)));
    const priv2 = b64url(new Uint8Array(await crypto2.subtle.exportKey("pkcs8", kp.privateKey)));
    writeFileSync(KEY, JSON.stringify({ pub, priv: priv2 }), { mode: 384 });
    console.log(`New witness key made. Send this public key to ProvenOwl to be listed:
  ${pub}`);
    return;
  }
  if (!process.argv.includes("--id")) throw new Error("Run with --id <your witness id>");
  const { priv } = JSON.parse(readFileSync(KEY, "utf8"));
  const sth = await (await fetch(`${API}/api/chain/sth`)).json();
  const k = PO_KEYS.find((x) => x.kid === sth.kid);
  if (!k) throw new Error("Unknown ProvenOwl key " + sth.kid);
  const pk = await crypto2.subtle.importKey("raw", unb64url(k.x), { name: "Ed25519" }, false, ["verify"]);
  if (!await crypto2.subtle.verify({ name: "Ed25519" }, pk, unb64url(sth.sig), sthMessage(sth.size, sth.root, sth.t))) throw new Error("ProvenOwl signature on the tree head is invalid!");
  const last = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : null;
  if (last && last.size > sth.size) throw new Error(`ALERT: log shrank from ${last.size} to ${sth.size}. Not co-signing.`);
  if (last && last.size > 0) {
    const p = await (await fetch(`${API}/api/chain/consistency?from=${last.size}&to=${sth.size}`)).json();
    if (!await verifyConsistency(last.size, sth.size, last.root, sth.root, p.proof ?? [])) throw new Error(`ALERT: tree head ${sth.size} is NOT consistent with ${last.size}. The log was rewritten or forked. Not co-signing.`);
  }
  const key = await crypto2.subtle.importKey("pkcs8", unb64url(priv), { name: "Ed25519" }, false, ["sign"]);
  const sig = b64url(new Uint8Array(await crypto2.subtle.sign({ name: "Ed25519" }, key, cosignMessage(sth.size, sth.root))));
  const r = await fetch(`${API}/api/chain/cosign`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ w: id, size: sth.size, root: sth.root, sig }) }).then((x) => x.json());
  if (!r.ok) throw new Error("Co-sign refused: " + r.error);
  writeFileSync(STATE, JSON.stringify({ size: sth.size, root: sth.root, at: (/* @__PURE__ */ new Date()).toISOString() }));
  console.log(`Co-signed Owl Chain head: ${sth.size} entries, root ${sth.root.slice(0, 16)}\u2026`);
}
main().catch((e) => {
  console.error(String(e?.message ?? e));
  process.exit(1);
});
