import { applyD1Migrations, env } from "cloudflare:test";

export async function setupDb(): Promise<void> {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
}
