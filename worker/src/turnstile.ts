export interface TurnstileResult {
  success: boolean;
  hostname?: string;
  action?: string;
  "error-codes"?: string[];
}

export function turnstileBypassAllowed(env: {
  ENVIRONMENT?: string;
  TURNSTILE_BYPASS?: string;
}): boolean {
  return env.ENVIRONMENT === "test" && env.TURNSTILE_BYPASS === "1";
}

export async function verifyTurnstileToken(opts: {
  secret: string;
  token: string;
  remoteip?: string;
  expectedHostnames: Set<string>;
  expectedAction?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const token = opts.token;
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) {
    return { ok: false, reason: "missing_token" };
  }
  if (!opts.secret) return { ok: false, reason: "missing_secret" };

  const body = new URLSearchParams({
    secret: opts.secret,
    response: token,
  });
  if (opts.remoteip) body.set("remoteip", opts.remoteip);

  let result: TurnstileResult;
  try {
    const fetchImpl = opts.fetchImpl ?? fetch;
    const response = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return { ok: false, reason: "siteverify_http" };
    result = (await response.json()) as TurnstileResult;
  } catch {
    return { ok: false, reason: "siteverify_network" };
  }

  if (!result.success) return { ok: false, reason: "turnstile_failed" };

  // Dummy test keys return hostname example.com and omit action. Production
  // secrets must match the configured frontend hostnames.
  if (opts.expectedHostnames.size > 0 && result.hostname) {
    const dummy = result.hostname === "example.com";
    if (!dummy && !opts.expectedHostnames.has(result.hostname)) {
      return { ok: false, reason: "hostname_mismatch" };
    }
  }
  if (opts.expectedAction && result.action && result.action !== opts.expectedAction) {
    return { ok: false, reason: "action_mismatch" };
  }
  return { ok: true };
}

export function parseHostnames(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean),
  );
}
