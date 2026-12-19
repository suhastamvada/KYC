import { decryptSecret, encryptSecret, hashIdentifier, randomHex } from "./crypto";
import { createSession } from "./session";
import { sessionCookie } from "./http";

const GITHUB_AUTH = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN = "https://github.com/login/oauth/access_token";
const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";

export async function startOAuth(
  env: Env,
  provider: "github" | "google",
  redirectTo: string,
  callbackUrl: string,
): Promise<Response> {
  const state = randomHex(16);
  await env.DB.prepare("INSERT INTO oauth_states (state, provider, redirect_to, created_at) VALUES (?, ?, ?, ?)")
    .bind(state, provider, redirectTo, new Date().toISOString())
    .run();

  if (provider === "github") {
    const url = new URL(GITHUB_AUTH);
    url.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("scope", "read:user public_repo");
    url.searchParams.set("state", state);
    return Response.redirect(url.toString(), 302);
  }

  const url = new URL(GOOGLE_AUTH);
  url.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  url.searchParams.set("redirect_uri", callbackUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  return Response.redirect(url.toString(), 302);
}

export async function finishOAuth(
  env: Env,
  provider: "github" | "google",
  request: Request,
  callbackUrl: string,
): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return new Response("Missing OAuth code", { status: 400 });

  const stored = await env.DB.prepare("SELECT provider, redirect_to, created_at FROM oauth_states WHERE state = ?")
    .bind(state)
    .first<{ provider: string; redirect_to: string | null; created_at: string }>();
  await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?").bind(state).run();
  if (!stored || stored.provider !== provider) return new Response("Invalid OAuth state", { status: 400 });

  const profile =
    provider === "github"
      ? await githubProfile(env, code, callbackUrl)
      : await googleProfile(env, code, callbackUrl);

  const userHash = await hashIdentifier(env.HASH_PEPPER, `${provider}:${profile.id}`);
  const now = new Date().toISOString();
  const encrypted = profile.accessToken
    ? await encryptSecret(env.TOKEN_ENCRYPTION_KEY, profile.accessToken)
    : null;

  await env.DB.prepare(
    `INSERT INTO users (user_hash, provider, display_name, verification_tier, account_created_at, github_login, encrypted_token, created_at, updated_at)
     VALUES (?, ?, ?, 'oauth', ?, ?, ?, ?, ?)
     ON CONFLICT(user_hash) DO UPDATE SET
       display_name = excluded.display_name,
       account_created_at = excluded.account_created_at,
       github_login = excluded.github_login,
       encrypted_token = excluded.encrypted_token,
       updated_at = excluded.updated_at`,
  )
    .bind(
      userHash,
      provider,
      profile.displayName,
      profile.accountCreatedAt,
      profile.githubLogin,
      encrypted,
      now,
      now,
    )
    .run();

  const cookie = await createSession(env, userHash);
  const redirect = safeRedirect(env, stored.redirect_to);
  return new Response(null, {
    status: 302,
    headers: {
      Location: redirect,
      "Set-Cookie": sessionCookie(env, cookie, 60 * 60 * 24 * 14),
    },
  });
}

export async function githubAccessToken(env: Env, encrypted: string | null): Promise<string | null> {
  if (!encrypted) return null;
  try {
    return await decryptSecret(env.TOKEN_ENCRYPTION_KEY, encrypted);
  } catch {
    return null;
  }
}

function safeRedirect(env: Env, redirectTo: string | null): string {
  const fallback = env.FRONTEND_URL || "https://suhastamvada.com";
  if (!redirectTo) return fallback;
  try {
    const target = new URL(redirectTo);
    const allowed = (env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (allowed.includes(target.origin)) return target.toString();
  } catch {
    /* ignore */
  }
  return fallback;
}

async function githubProfile(env: Env, code: string, callbackUrl: string) {
  const tokenRes = await fetch(GITHUB_TOKEN, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: callbackUrl,
    }),
  });
  const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string };
  if (!tokenJson.access_token) throw new Error(tokenJson.error || "GitHub token exchange failed");

  const userRes = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${tokenJson.access_token}`,
      "User-Agent": "kyc-portal",
      Accept: "application/vnd.github+json",
    },
  });
  const user = (await userRes.json()) as { id: number; login: string; name?: string; created_at?: string };
  return {
    id: String(user.id),
    displayName: user.login,
    githubLogin: user.login,
    accountCreatedAt: user.created_at ?? null,
    accessToken: tokenJson.access_token,
  };
}

async function googleProfile(env: Env, code: string, callbackUrl: string) {
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    code,
    grant_type: "authorization_code",
    redirect_uri: callbackUrl,
  });
  const tokenRes = await fetch(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string };
  if (!tokenJson.access_token) throw new Error(tokenJson.error || "Google token exchange failed");

  const userRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  const user = (await userRes.json()) as { sub: string; name?: string; email?: string };
  return {
    id: user.sub,
    displayName: user.name || user.email || "Google user",
    githubLogin: null,
    accountCreatedAt: null,
    accessToken: null,
  };
}
