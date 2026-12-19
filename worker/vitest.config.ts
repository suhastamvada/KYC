import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: {
            SESSION_SECRET: "test-session-secret-value-32bytes!!",
            HASH_PEPPER: "test-hash-pepper-value-32-bytes!!",
            TOKEN_ENCRYPTION_KEY: "test-token-encryption-key-32b!!",
            ALTCHA_HMAC_KEY: "test-altcha-hmac-key-32-bytes!!!!",
            GITHUB_CLIENT_ID: "test-github-client",
            GITHUB_CLIENT_SECRET: "test-github-secret",
            GOOGLE_CLIENT_ID: "test-google-client",
            GOOGLE_CLIENT_SECRET: "test-google-secret",
            GITHUB_BOT_TOKEN: "test-bot-token",
            TURNSTILE_SECRET: "1x0000000000000000000000000000000AA",
            TURNSTILE_SITEKEY: "1x00000000000000000000AA",
            ENVIRONMENT: "test",
            TURNSTILE_BYPASS: "1",
            GITHUB_MOCK: "1",
            MIN_FORM_MS: "3000",
            ALTCHA_MAX_NUMBER: "2500",
            RATE_LIMIT_MAX: "5",
            RATE_LIMIT_WINDOW_SEC: "600",
            ALLOWED_ORIGINS: "https://suhastamvada.com,http://localhost:8000",
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
  };
});
