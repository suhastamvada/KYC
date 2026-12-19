export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

export function error(message: string, status: number, extra: Record<string, unknown> = {}): Response {
  return json({ error: message, ...extra }, status);
}

export function parseOrigins(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function corsHeaders(request: Request, allowed: string[]): Headers {
  const origin = request.headers.get("Origin") ?? "";
  const headers = new Headers();
  if (origin && allowed.includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Vary", "Origin");
  }
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  headers.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  headers.set("Access-Control-Max-Age", "86400");
  return headers;
}

export function withCors(response: Response, request: Request, allowed: string[]): Response {
  const headers = corsHeaders(request, allowed);
  const out = new Response(response.body, response);
  headers.forEach((value, key) => out.headers.set(key, value));
  return out;
}

export async function readJson<T>(request: Request): Promise<T | null> {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.includes("application/json")) return null;
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

export function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "0.0.0.0";
}

export function cfMeta(request: Request): { asn: number | null; asOrganization: string | null; colo: string | null } {
  const cf = request.cf;
  return {
    asn: typeof cf?.asn === "number" ? cf.asn : null,
    asOrganization: typeof cf?.asOrganization === "string" ? cf.asOrganization : null,
    colo: typeof cf?.colo === "string" ? cf.colo : null,
  };
}

export function cookieSameSite(env: Env): "None" | "Lax" {
  return String(env.COOKIE_SAMESITE) === "Lax" ? "Lax" : "None";
}

export function sessionCookie(env: Env, value: string, maxAgeSec: number): string {
  const sameSite = cookieSameSite(env);
  const secure = sameSite === "None" || String(env.ENVIRONMENT) === "production" ? "; Secure" : "";
  return `kyc_session=${value}; HttpOnly; Path=/; Max-Age=${maxAgeSec}; SameSite=${sameSite}${secure}`;
}

export function clearSessionCookie(env: Env): string {
  const sameSite = cookieSameSite(env);
  const secure = sameSite === "None" || String(env.ENVIRONMENT) === "production" ? "; Secure" : "";
  return `kyc_session=; HttpOnly; Path=/; Max-Age=0; SameSite=${sameSite}${secure}`;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}
