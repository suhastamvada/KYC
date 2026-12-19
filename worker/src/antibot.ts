import { hmacSha256Hex, randomHex, timingSafeEqual } from "./crypto";
import { verifyAltchaPayload } from "./altcha";
import { parseHostnames, turnstileBypassAllowed, verifyTurnstileToken } from "./turnstile";
import { clientIp } from "./http";

export interface MutationGuardInput {
  turnstileToken?: string;
  altcha?: string;
  honeypot?: string;
  formToken?: string;
  turnstileAction?: string;
}

export async function issueFormToken(env: Env): Promise<{ token: string; issuedAt: number }> {
  const issuedAt = Date.now();
  const nonce = randomHex(12);
  const token = `${issuedAt}.${nonce}.${await hmacSha256Hex(env.SESSION_SECRET, `${issuedAt}.${nonce}`)}`;
  await env.DB.prepare("INSERT INTO form_tokens (token, issued_at, used) VALUES (?, ?, 0)")
    .bind(token, issuedAt)
    .run();
  return { token, issuedAt };
}

export async function enforceMutationGuards(
  env: Env,
  request: Request,
  input: MutationGuardInput,
): Promise<{ ok: true } | { ok: false; status: number; reason: string }> {
  if (typeof input.honeypot === "string" && input.honeypot.trim() !== "") {
    return { ok: false, status: 400, reason: "honeypot" };
  }

  const timing = await checkFormTiming(env, input.formToken);
  if (!timing.ok) return timing;

  if (!turnstileBypassAllowed(env)) {
    const turnstile = await verifyTurnstileToken({
      secret: env.TURNSTILE_SECRET,
      token: input.turnstileToken ?? "",
      remoteip: clientIp(request),
      expectedHostnames: parseHostnames(env.TURNSTILE_HOSTNAMES),
      expectedAction: input.turnstileAction,
    });
    if (!turnstile.ok) return { ok: false, status: 403, reason: turnstile.reason };
  }

  if (!input.altcha) return { ok: false, status: 400, reason: "missing_altcha" };
  const altcha = await verifyAltchaPayload(env.ALTCHA_HMAC_KEY, input.altcha);
  if (!altcha.ok) return { ok: false, status: 400, reason: altcha.reason };

  const used = await env.DB.prepare("SELECT challenge FROM altcha_used WHERE challenge = ?")
    .bind(altcha.challenge)
    .first();
  if (used) return { ok: false, status: 400, reason: "altcha_replay" };
  await env.DB.prepare("INSERT INTO altcha_used (challenge, used_at) VALUES (?, ?)")
    .bind(altcha.challenge, new Date().toISOString())
    .run();

  return { ok: true };
}

async function checkFormTiming(
  env: Env,
  formToken: string | undefined,
): Promise<{ ok: true } | { ok: false; status: number; reason: string }> {
  if (!formToken) return { ok: false, status: 400, reason: "missing_form_token" };
  const parts = formToken.split(".");
  if (parts.length !== 3) return { ok: false, status: 400, reason: "bad_form_token" };
  const [issuedRaw, nonce, sig] = parts;
  const expected = await hmacSha256Hex(env.SESSION_SECRET, `${issuedRaw}.${nonce}`);
  if (!timingSafeEqual(expected, sig)) return { ok: false, status: 400, reason: "bad_form_token" };

  const row = await env.DB.prepare("SELECT issued_at, used FROM form_tokens WHERE token = ?")
    .bind(formToken)
    .first<{ issued_at: number; used: number }>();
  if (!row) return { ok: false, status: 400, reason: "unknown_form_token" };
  if (row.used) return { ok: false, status: 400, reason: "form_token_replay" };

  const minMs = Number(env.MIN_FORM_MS || "3000");
  const maxMs = Number(env.MAX_FORM_MS || "7200000");
  const elapsed = Date.now() - row.issued_at;
  if (elapsed < minMs) return { ok: false, status: 400, reason: "form_too_fast" };
  if (elapsed > maxMs) return { ok: false, status: 400, reason: "form_expired" };

  await env.DB.prepare("UPDATE form_tokens SET used = 1 WHERE token = ?").bind(formToken).run();
  return { ok: true };
}
