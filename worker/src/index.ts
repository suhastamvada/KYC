import { createAltchaChallenge } from "./altcha";
import { enforceMutationGuards, issueFormToken } from "./antibot";
import {
  castAmendmentVote,
  castProposalVote,
  recordRevision,
  submitAmendment,
  submitProposal,
} from "./actions";
import { error, json, parseOrigins, readJson, withCors, clientIp, clearSessionCookie } from "./http";
import { finishOAuth, startOAuth } from "./oauth";
import { consumeRateLimit } from "./ratelimit";
import { destroySession, loadSessionUser } from "./session";
import { buildTally } from "./tally";
import { hashIdentifier } from "./crypto";

const SECTIONS = new Set(["problem", "evidence", "reform", "tradeoffs", "affected"]);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const allowed = parseOrigins(env.ALLOWED_ORIGINS);
    if (request.method === "OPTIONS") {
      return withCors(new Response(null, { status: 204 }), request, allowed);
    }
    try {
      const response = await route(request, env);
      return withCors(response, request, allowed);
    } catch (err) {
      console.error(JSON.stringify({ message: "unhandled", error: err instanceof Error ? err.message : String(err) }));
      return withCors(error("Internal error", 500), request, allowed);
    }
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "GET" && (path === "/" || path === "/health")) {
    return json({ ok: true, service: "kyc-api" });
  }

  if (request.method === "GET" && path === "/api/config") {
    return json({
      turnstileSitekey: env.TURNSTILE_SITEKEY || "",
      github: Boolean(env.GITHUB_CLIENT_ID),
      google: Boolean(env.GOOGLE_CLIENT_ID),
      verificationTierDefault: "oauth",
      aadhaarPaused: true,
    });
  }

  if (request.method === "GET" && path === "/api/challenge") {
    const maxnumber = Number(env.ALTCHA_MAX_NUMBER || "80000");
    const expires = Math.floor(Date.now() / 1000) + 10 * 60;
    const challenge = await createAltchaChallenge(env.ALTCHA_HMAC_KEY, maxnumber, expires);
    const form = await issueFormToken(env);
    return json({ ...challenge, formToken: form.token, issuedAt: form.issuedAt });
  }

  if (request.method === "GET" && path === "/api/me") {
    const user = await loadSessionUser(env, request);
    if (!user) return json({ user: null });
    return json({
      user: {
        displayName: user.display_name,
        provider: user.provider,
        verificationTier: user.verification_tier,
        accountCreatedAt: user.account_created_at,
      },
    });
  }

  if (request.method === "GET" && path === "/auth/github") {
    return startOAuth(env, "github", url.searchParams.get("redirect") || env.FRONTEND_URL, `${url.origin}/auth/github/callback`);
  }
  if (request.method === "GET" && path === "/auth/github/callback") {
    return finishOAuth(env, "github", request, `${url.origin}/auth/github/callback`);
  }
  if (request.method === "GET" && path === "/auth/google") {
    return startOAuth(env, "google", url.searchParams.get("redirect") || env.FRONTEND_URL, `${url.origin}/auth/google/callback`);
  }
  if (request.method === "GET" && path === "/auth/google/callback") {
    return finishOAuth(env, "google", request, `${url.origin}/auth/google/callback`);
  }
  if (request.method === "POST" && path === "/auth/logout") {
    await destroySession(env, request);
    return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(env) });
  }

  if (request.method === "GET" && path === "/api/tally") {
    const tallies = await buildTally(env);
    return json({ generatedAt: new Date().toISOString(), proposals: tallies });
  }

  const tallyMatch = path.match(/^\/api\/tally\/(\d+)$/);
  if (request.method === "GET" && tallyMatch) {
    const tallies = await buildTally(env, Number(tallyMatch[1]));
    return json({ generatedAt: new Date().toISOString(), proposal: tallies[0] ?? null });
  }

  const amendmentsList = path.match(/^\/api\/proposals\/(\d+)\/amendments$/);
  if (request.method === "GET" && amendmentsList) {
    return listAmendments(env, Number(amendmentsList[1]));
  }

  if (request.method === "POST" && path === "/api/proposals") {
    return mutate(env, request, async (user, body) => {
      const title = str(body.title);
      const problem = str(body.problem);
      const evidence = str(body.evidence);
      const reform = str(body.reform);
      const tradeoffs = str(body.tradeoffs);
      const affected = str(body.affected);
      if (!title || !problem || !evidence || !reform || !tradeoffs || !affected) {
        return error("All five proposal sections and a title are required", 400);
      }
      const discussion = await submitProposal(env, user, request, {
        title,
        problem,
        evidence,
        reform,
        tradeoffs,
        affected,
      });
      return json({ ok: true, discussion });
    }, "proposal");
  }

  const voteMatch = path.match(/^\/api\/proposals\/(\d+)\/vote$/);
  if (request.method === "POST" && voteMatch) {
    return mutate(env, request, async (user, body) => {
      const vote = body.vote;
      if (vote !== "up" && vote !== "down" && vote !== "clear") return error("vote must be up, down, or clear", 400);
      const result = await castProposalVote(env, user, request, Number(voteMatch[1]), vote);
      return json({ ok: true, ...result });
    }, "vote");
  }

  const amendMatch = path.match(/^\/api\/proposals\/(\d+)\/amendments$/);
  if (request.method === "POST" && amendMatch) {
    return mutate(env, request, async (user, body) => {
      const kind = body.kind;
      const section = str(body.section);
      const text = str(body.body);
      if (kind !== "amendment" && kind !== "objection") return error("kind must be amendment or objection", 400);
      if (!SECTIONS.has(section)) return error("section must be one of the five proposal sections", 400);
      if (!text) return error("body is required", 400);
      const created = await submitAmendment(env, user, Number(amendMatch[1]), { kind, section, body: text });
      return json({ ok: true, amendment: created });
    }, "amendment");
  }

  const amendVote = path.match(/^\/api\/amendments\/([a-zA-Z0-9]+)\/vote$/);
  if (request.method === "POST" && amendVote) {
    return mutate(env, request, async (user, body) => {
      const vote = body.vote;
      if (vote !== "up" && vote !== "down" && vote !== "clear") return error("vote must be up, down, or clear", 400);
      const result = await castAmendmentVote(env, user, request, amendVote[1], vote);
      return json({ ok: true, ...result });
    }, "vote");
  }

  const revisionMatch = path.match(/^\/api\/proposals\/(\d+)\/revision$/);
  if (request.method === "POST" && revisionMatch) {
    return mutate(env, request, async (user, body) => {
      const result = await recordRevision(env, user, Number(revisionMatch[1]), str(body.note) || undefined);
      return json({ ok: true, ...result });
    }, "amendment");
  }

  return error("Not found", 404);
}

async function mutate(
  env: Env,
  request: Request,
  handler: (user: NonNullable<Awaited<ReturnType<typeof loadSessionUser>>>, body: Record<string, unknown>) => Promise<Response>,
  action: string,
): Promise<Response> {
  const user = await loadSessionUser(env, request);
  if (!user) return error("Sign in required", 401);

  const ipHash = await hashIdentifier(env.HASH_PEPPER, `ip:${clientIp(request)}`);
  const ipLimit = await consumeRateLimit(env, `ip:${ipHash}`);
  if (!ipLimit.ok) return error("Rate limit exceeded", 429, { retryAfterSec: ipLimit.retryAfterSec });
  const userLimit = await consumeRateLimit(env, `user:${user.user_hash}`);
  if (!userLimit.ok) return error("Rate limit exceeded", 429, { retryAfterSec: userLimit.retryAfterSec });

  const body = (await readJson<Record<string, unknown>>(request)) ?? {};
  const guards = await enforceMutationGuards(env, request, {
    turnstileToken: str(body.turnstileToken),
    altcha: str(body.altcha),
    honeypot: typeof body.website === "string" ? body.website : "",
    formToken: str(body.formToken),
    turnstileAction: action,
  });
  if (!guards.ok) return error("Request rejected", guards.status, { reason: guards.reason });
  return handler(user, body);
}

async function listAmendments(env: Env, discussionNumber: number): Promise<Response> {
  const rows = await env.DB.prepare(
    `SELECT a.id, a.kind, a.section, a.body, a.author_display, a.author_provider, a.comment_url, a.created_at,
            SUM(CASE WHEN v.vote = 'up' THEN 1 ELSE 0 END) as up,
            SUM(CASE WHEN v.vote = 'down' THEN 1 ELSE 0 END) as down
     FROM amendments a
     LEFT JOIN amendment_votes v ON v.amendment_id = a.id
     WHERE a.discussion_number = ?
     GROUP BY a.id
     ORDER BY a.created_at DESC`,
  )
    .bind(discussionNumber)
    .all();
  return json({ amendments: rows.results ?? [] });
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
