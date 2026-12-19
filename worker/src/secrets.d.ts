// Secrets and test-only flags are not declared in wrangler.toml vars.
interface Env {
  SESSION_SECRET: string;
  HASH_PEPPER: string;
  TOKEN_ENCRYPTION_KEY: string;
  ALTCHA_HMAC_KEY: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GITHUB_BOT_TOKEN: string;
  TURNSTILE_SECRET: string;
  TURNSTILE_BYPASS?: string;
  GITHUB_MOCK?: string;
  TEST_MIGRATIONS?: import("@cloudflare/vitest-plugin").D1Migration[];
}
