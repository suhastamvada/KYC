import { hmacSha256Hex, randomHex, timingSafeEqual } from "./crypto";
import { readCookie } from "./http";

export interface SessionUser {
  user_hash: string;
  provider: "github" | "google";
  display_name: string;
  verification_tier: string;
  account_created_at: string | null;
  github_login: string | null;
  encrypted_token: string | null;
}

export async function signSessionId(secret: string, sessionId: string): Promise<string> {
  const sig = await hmacSha256Hex(secret, sessionId);
  return `${sessionId}.${sig}`;
}

export async function verifySessionCookie(secret: string, cookie: string | null): Promise<string | null> {
  if (!cookie) return null;
  const dot = cookie.lastIndexOf(".");
  if (dot <= 0) return null;
  const sessionId = cookie.slice(0, dot);
  const sig = cookie.slice(dot + 1);
  const expected = await hmacSha256Hex(secret, sessionId);
  if (!timingSafeEqual(expected, sig)) return null;
  return sessionId;
}

export async function createSession(env: Env, userHash: string, ttlSec = 60 * 60 * 24 * 14): Promise<string> {
  const sessionId = randomHex(24);
  const now = new Date();
  const expires = new Date(now.getTime() + ttlSec * 1000);
  await env.DB.prepare(
    "INSERT INTO sessions (session_id, user_hash, expires_at, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(sessionId, userHash, expires.toISOString(), now.toISOString())
    .run();
  return signSessionId(env.SESSION_SECRET, sessionId);
}

export async function loadSessionUser(env: Env, request: Request): Promise<SessionUser | null> {
  const raw = readCookie(request, "kyc_session");
  const sessionId = await verifySessionCookie(env.SESSION_SECRET, raw);
  if (!sessionId) return null;
  const row = await env.DB.prepare(
    `SELECT u.user_hash, u.provider, u.display_name, u.verification_tier, u.account_created_at,
            u.github_login, u.encrypted_token, s.expires_at
     FROM sessions s JOIN users u ON u.user_hash = s.user_hash
     WHERE s.session_id = ?`,
  )
    .bind(sessionId)
    .first<SessionUser & { expires_at: string }>();
  if (!row) return null;
  if (Date.parse(row.expires_at) < Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE session_id = ?").bind(sessionId).run();
    return null;
  }
  return row;
}

export async function destroySession(env: Env, request: Request): Promise<void> {
  const raw = readCookie(request, "kyc_session");
  const sessionId = await verifySessionCookie(env.SESSION_SECRET, raw);
  if (!sessionId) return;
  await env.DB.prepare("DELETE FROM sessions WHERE session_id = ?").bind(sessionId).run();
}
