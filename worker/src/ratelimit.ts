export async function consumeRateLimit(
  env: Env,
  bucketKey: string,
): Promise<{ ok: true; remaining: number } | { ok: false; retryAfterSec: number }> {
  const windowSec = Number(env.RATE_LIMIT_WINDOW_SEC || "600");
  const max = Number(env.RATE_LIMIT_MAX || "30");
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - (now % windowSec);

  const row = await env.DB.prepare(
    "SELECT count FROM rate_limits WHERE bucket_key = ? AND window_start = ?",
  )
    .bind(bucketKey, windowStart)
    .first<{ count: number }>();

  const count = row?.count ?? 0;
  if (count >= max) {
    return { ok: false, retryAfterSec: windowStart + windowSec - now };
  }

  await env.DB.prepare(
    `INSERT INTO rate_limits (bucket_key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(bucket_key, window_start) DO UPDATE SET count = count + 1`,
  )
    .bind(bucketKey, windowStart)
    .run();

  return { ok: true, remaining: Math.max(0, max - count - 1) };
}
