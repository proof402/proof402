/**
 * Proof402-Signature verification (see indexer/sign.go):
 *
 *   message   = "proof402-answer/v1\n" + request URI + "\n" + body
 *   secp256k1 = EIP-191 personal signature over keccak256(message), from the published address
 *   mldsa65   = ML-DSA-65 over message, context "proof402-answer/v1"
 *
 * Both must verify. Libraries load on demand.
 */
export const SIGN_DOMAIN = "proof402-answer/v1";

export type KeysDoc = { keys: { keyid: string; secp256k1: string; mldsa65: string }[] };
export type SigResult = { keyid: string; signer: string; secp256k1: boolean; mldsa65: boolean; error?: string };

export function parseSignature(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export function signedMessage(uri: string, body: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(`${SIGN_DOMAIN}\n${uri}\n`);
  const m = new Uint8Array(head.length + body.length);
  m.set(head);
  m.set(body, head.length);
  return m;
}

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function verifyAnswer(uri: string, body: Uint8Array, header: string, keys: KeysDoc): Promise<SigResult> {
  const p = parseSignature(header);
  const key = keys.keys.find((k) => k.keyid === p.keyid);
  if (!key) return { keyid: p.keyid ?? "", signer: "", secp256k1: false, mldsa65: false, error: "signed by a key that is not published" };
  const msg = signedMessage(uri, body);
  const [{ keccak256, recoverMessageAddress }, { ml_dsa65 }] = await Promise.all([import("viem"), import("@noble/post-quantum/ml-dsa.js")]);
  let ec = false;
  try {
    const who = await recoverMessageAddress({ message: { raw: keccak256(msg) }, signature: p.secp256k1 as `0x${string}` });
    ec = who.toLowerCase() === key.secp256k1.toLowerCase();
  } catch {
    ec = false;
  }
  let ml = false;
  try {
    ml = ml_dsa65.verify(b64(p.mldsa65 ?? ""), msg, b64(key.mldsa65), { context: new TextEncoder().encode(SIGN_DOMAIN) });
  } catch {
    ml = false;
  }
  return { keyid: key.keyid, signer: key.secp256k1, secp256k1: ec, mldsa65: ml };
}

/** Fetches one API answer and checks its signature against the published keys. */
export async function checkSignedAnswer(path: string): Promise<SigResult> {
  const [res, keys] = await Promise.all([fetch(path, { headers: { accept: "application/json" }, cache: "no-store" }), fetch("/.well-known/proof402-keys.json").then((r) => r.json() as Promise<KeysDoc>)]);
  const header = res.headers.get("proof402-signature");
  if (!header) return { keyid: "", signer: "", secp256k1: false, mldsa65: false, error: "the answer carries no signature" };
  const u = new URL(res.url);
  return verifyAnswer(u.pathname + u.search, new Uint8Array(await res.arrayBuffer()), header, keys);
}
