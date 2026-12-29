import { parse } from "#validation";

// Python sorts strings by Unicode scalar value. JS default sort uses UTF-16.
// Serialize directly so integer-like keys are not reordered by JSON.stringify.
function compareKeys(a: string, b: string): number {
  const right = b[Symbol.iterator]();
  for (const char of a) {
    const other = right.next();
    if (other.done) return 1;
    if (char !== other.value) return char.codePointAt(0)! - other.value.codePointAt(0)!;
  }
  return right.next().done ? 0 : -1;
}

export function canonical(value: unknown): string {
  if (value === null || typeof value === "boolean" || Number.isSafeInteger(value))
    return JSON.stringify(value);
  if (typeof value === "string") {
    if (/[\uD800-\uDFFF]/u.test(value)) throw new Error("Invalid Unicode");
    return JSON.stringify(value);
  }
  if (typeof value !== "object") throw new Error("Expected lossless JSON");
  const array = Array.isArray(value);
  if (!array && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
    throw new Error("Expected JSON object");
  const keys = Object.keys(value);
  if (Reflect.ownKeys(value).length !== keys.length + Number(array)) throw new Error("Hidden data");
  const field = (key: string) => {
    const prop = Object.getOwnPropertyDescriptor(value, key);
    if (!prop || !("value" in prop)) throw new Error("Expected JSON field");
    return canonical(prop.value);
  };
  if (array) {
    if (keys.length !== value.length || keys.some((k, i) => k !== String(i)))
      throw new Error("Invalid array");
    return "[" + keys.map(field).join(",") + "]";
  }
  return (
    "{" +
    keys
      .sort(compareKeys)
      .map((k) => canonical(k) + ":" + field(k))
      .join(",") +
    "}"
  );
}

// Apply at ingress before JSON.parse discards decimal notation and duplicate keys.
export function parseCanonicalJson(raw: string): unknown {
  let fields = 0;
  for (const [token] of raw.matchAll(/"(?:[^"\\]|\\.)*"|-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|:/g)) {
    if (token === ":") fields++;
    else if (!token.startsWith('"') && /[.eE]/.test(token)) throw new Error("Integer notation required");
  }
  const data: unknown = JSON.parse(raw, (_, value: unknown) => {
    if (value && typeof value === "object" && !Array.isArray(value)) fields -= Object.keys(value).length;
    return value;
  });
  if (fields !== 0) throw new Error("Duplicate key");
  canonical(data);
  return data;
}

const utf8 = new TextEncoder();
async function sha256(data: unknown) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", utf8.encode(canonical(data)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function computeActionInputsHash(inputs: unknown) {
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs))
    throw new Error("Expected inputs object");
  return sha256(inputs);
}
export async function computeApprovalDigest(data: unknown) {
  return sha256(parse("ApprovalRequest", data));
}

function bytes(hex: string) {
  return Uint8Array.from(hex.match(/../g)!, (pair) => Number.parseInt(pair, 16));
}

// The pinned raw public key is never a field in the submitted record.
export async function verifyApprovalRecord(data: unknown, publicKey: string): Promise<boolean> {
  const before = canonical(data);
  const { request, action_digest, signature } = parse("ApprovalRecord", data);
  if (!/^[a-f0-9]{64}$/.test(publicKey) || (await computeApprovalDigest(request)) !== action_digest)
    return false;
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey("raw", bytes(publicKey), "Ed25519", false, ["verify"]);
  const valid = await subtle.verify(
    "Ed25519",
    key,
    bytes(signature),
    utf8.encode("pebble.approval.v1:" + action_digest),
  );
  return valid && canonical(data) === before;
}
