import { hmacSha256Hex, randomHex, sha256Hex, timingSafeEqual } from "./crypto";

export interface AltchaChallenge {
  algorithm: "SHA-256";
  challenge: string;
  maxnumber: number;
  salt: string;
  signature: string;
}

export interface AltchaPayload {
  algorithm: string;
  challenge: string;
  number: number;
  salt: string;
  signature: string;
}

export async function createAltchaChallenge(
  hmacKey: string,
  maxnumber: number,
  expiresAtUnix: number,
): Promise<AltchaChallenge> {
  const salt = `${randomHex(12)}?expires=${expiresAtUnix}&`;
  const number = randomInt(maxnumber);
  const challenge = await sha256Hex(salt + String(number));
  const signature = await hmacSha256Hex(hmacKey, challenge);
  return { algorithm: "SHA-256", challenge, maxnumber, salt, signature };
}

export function parseAltchaPayload(raw: string): AltchaPayload | null {
  try {
    const json = JSON.parse(atob(raw)) as AltchaPayload;
    if (
      typeof json.algorithm !== "string" ||
      typeof json.challenge !== "string" ||
      typeof json.salt !== "string" ||
      typeof json.signature !== "string" ||
      !Number.isInteger(json.number)
    ) {
      return null;
    }
    return json;
  } catch {
    return null;
  }
}

export async function verifyAltchaPayload(
  hmacKey: string,
  raw: string,
  nowUnix = Math.floor(Date.now() / 1000),
): Promise<{ ok: true; challenge: string } | { ok: false; reason: string }> {
  const payload = parseAltchaPayload(raw);
  if (!payload) return { ok: false, reason: "invalid_payload" };
  if (payload.algorithm !== "SHA-256") return { ok: false, reason: "unsupported_algorithm" };

  const expectedSig = await hmacSha256Hex(hmacKey, payload.challenge);
  if (!timingSafeEqual(expectedSig, payload.signature.toLowerCase())) {
    return { ok: false, reason: "bad_signature" };
  }

  const digest = await sha256Hex(payload.salt + String(payload.number));
  if (!timingSafeEqual(digest, payload.challenge.toLowerCase())) {
    return { ok: false, reason: "bad_solution" };
  }

  const expires = extractExpires(payload.salt);
  if (expires !== null && nowUnix > expires) {
    return { ok: false, reason: "expired" };
  }

  return { ok: true, challenge: payload.challenge };
}

export async function solveAltchaChallenge(challenge: AltchaChallenge): Promise<string> {
  for (let n = 0; n <= challenge.maxnumber; n++) {
    const digest = await sha256Hex(challenge.salt + String(n));
    if (digest === challenge.challenge) {
      const payload: AltchaPayload = {
        algorithm: challenge.algorithm,
        challenge: challenge.challenge,
        number: n,
        salt: challenge.salt,
        signature: challenge.signature,
      };
      return btoa(JSON.stringify(payload));
    }
  }
  throw new Error("ALTCHA solution not found");
}

function extractExpires(salt: string): number | null {
  const q = salt.split("?")[1];
  if (!q) return null;
  const params = new URLSearchParams(q.endsWith("&") ? q.slice(0, -1) : q);
  const raw = params.get("expires");
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function randomInt(max: number): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % (max + 1);
}
