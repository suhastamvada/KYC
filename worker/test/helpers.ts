import { applyD1Migrations, env } from "cloudflare:test";
import { solveAltchaChallenge, type AltchaChallenge } from "../src/altcha";
import { createSession } from "../src/session";

export async function setupDb(): Promise<void> {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS ?? []);
}

export async function seedUser(opts: {
  userHash: string;
  provider: "github" | "google";
  displayName: string;
  accountCreatedAt?: string | null;
}): Promise<string> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO users (user_hash, provider, display_name, verification_tier, account_created_at, github_login, encrypted_token, created_at, updated_at)
     VALUES (?, ?, ?, 'oauth', ?, ?, NULL, ?, ?)`,
  )
    .bind(
      opts.userHash,
      opts.provider,
      opts.displayName,
      opts.accountCreatedAt ?? null,
      opts.provider === "github" ? opts.displayName : null,
      now,
      now,
    )
    .run();
  return createSession(env, opts.userHash);
}

export async function freshMutationFields(): Promise<{
  altcha: string;
  formToken: string;
}> {
  const challengeRes = await envFetch("/api/challenge");
  const challenge = (await challengeRes.json()) as AltchaChallenge & { formToken: string };
  const altcha = await solveAltchaChallenge(challenge);
  await env.DB.prepare("UPDATE form_tokens SET issued_at = ? WHERE token = ?")
    .bind(Date.now() - 5000, challenge.formToken)
    .run();
  return { altcha, formToken: challenge.formToken };
}

export async function envFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const { exports } = await import("cloudflare:workers");
  return exports.default.fetch(`https://kyc-api.test${path}`, init);
}
