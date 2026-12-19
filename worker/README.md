# KYC Worker API

Cloudflare Worker + D1 backend for the KYC portal. The static site on
`suhastamvada.com` stays on GitHub Pages. This Worker adds GitHub/Google
sign-in, on-site proposal submission, binary voting, and structured
amendments, while GitHub Discussions remain the auditable public record.

Anon Aadhaar is paused for the pilot. Every user row still stores
`verification_tier` (default `oauth`) so a later Aadhaar tier can be added
without a schema rewrite.

## Architecture

- **GitHub Pages** serves `site/` and reads `data/proposals.json`.
- **This Worker** authenticates citizens, writes Discussions/reactions via
  GitHub GraphQL, and stores Google votes plus anti-abuse telemetry in D1.
- **Tally workflow** (`.github/workflows/tally.yml`) still snapshots GitHub
  reactions every 6 hours and appends `data/vote-history.json`. If the
  repository variable `WORKER_TALLY_URL` is set, it also pulls Google votes
  from `GET /api/tally`.

GitHub-authenticated users create Discussions and toggle 👍/👎 as themselves.
Google-authenticated users are posted by the KYC bot token with attribution
in the body; their votes live in D1 (strictly one vote per user per proposal).

## Free-tier pieces

| Need | Service |
| --- | --- |
| API | Workers Free |
| Sessions, votes, rate limits | D1 Free |
| Bot check | Turnstile |
| Proof of work | ALTCHA (self-hosted in the Worker) |
| Public site | GitHub Pages |

## Prerequisites

- Node 22+
- A Cloudflare account on the Workers Free plan
- GitHub OAuth App
- Google OAuth client
- Turnstile widget
- A GitHub personal access token or GitHub App token for the KYC bot
  (`public_repo` on `suhastamvada/KYC`)

## 1. Install

```bash
cd worker
npm ci --legacy-peer-deps
```

`npm ci --legacy-peer-deps` is currently required because npm 10's peer
resolver crashes on this Vitest tree. The lockfile is otherwise standard.

## 2. Create the D1 database

```bash
npx wrangler login
npx wrangler d1 create kyc
```

Copy the printed `database_id` into `wrangler.toml`, replacing the
placeholder `00000000-0000-0000-0000-000000000000`.

Apply migrations:

```bash
npx wrangler d1 migrations apply kyc --local
npx wrangler d1 migrations apply kyc --remote
```

## 3. Configure OAuth apps

### GitHub

1. GitHub → Settings → Developer settings → OAuth Apps → New OAuth App
2. Homepage: `https://suhastamvada.com`
3. Callback: `https://<worker-host>/auth/github/callback`
4. Scopes requested by the Worker: `read:user public_repo`

### Google

1. Google Cloud Console → APIs & Services → Credentials → OAuth client ID
2. Application type: Web
3. Authorized JavaScript origins: `https://suhastamvada.com`
4. Authorized redirect URI: `https://<worker-host>/auth/google/callback`

For local development also add:

- GitHub callback `http://127.0.0.1:8787/auth/github/callback`
- Google origin `http://localhost:8000` and callback
  `http://127.0.0.1:8787/auth/google/callback`

## 4. Turnstile

Create a widget at Cloudflare Dashboard → Turnstile.

- Domains: `suhastamvada.com`, `www.suhastamvada.com`, and `localhost` for
  local work
- Mode: Managed

Put the sitekey in `wrangler.toml` as `TURNSTILE_SITEKEY` (public) and store
the secret with Wrangler (below). Production hostnames are checked against
`TURNSTILE_HOSTNAMES`.

The Worker verifies every mutation with Siteverify. A bypass exists only
when **both** `ENVIRONMENT=test` and `TURNSTILE_BYPASS=1`. Do not set those
in production.

## 5. Secrets

Copy `.dev.vars.example` to `.dev.vars` for local development. Never commit
`.dev.vars`.

```bash
npx wrangler secret put SESSION_SECRET
npx wrangler secret put HASH_PEPPER
npx wrangler secret put TOKEN_ENCRYPTION_KEY
npx wrangler secret put ALTCHA_HMAC_KEY
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put GITHUB_BOT_TOKEN
npx wrangler secret put TURNSTILE_SECRET
```

Use long random values for `SESSION_SECRET`, `HASH_PEPPER`,
`TOKEN_ENCRYPTION_KEY`, and `ALTCHA_HMAC_KEY`.

`GITHUB_BOT_TOKEN` must be able to create Discussions and comments on
`suhastamvada/KYC`. Google users cannot post as themselves on GitHub, so
the bot posts with a clear attribution line.

## 6. Deploy

```bash
npx wrangler deploy
```

Note the `*.workers.dev` URL, or attach `api.suhastamvada.com` as a custom
domain. Then set `API_BASE` in `site/index.html` to that origin and push.
Until `API_BASE` is set, the site keeps the original GitHub-only UI.

Optional: GitHub repo → Settings → Variables → `WORKER_TALLY_URL` =
`https://<worker-host>` so the tally workflow can merge D1 Google votes.

If the Worker is on `*.workers.dev`, keep `COOKIE_SAMESITE=None` (the
default) so the GitHub Pages origin can send the session cookie. If you
put the Worker on `api.suhastamvada.com`, you may switch to `Lax`.

## 7. Local development

```bash
# terminal 1
cd worker
npx wrangler d1 migrations apply kyc --local
npx wrangler dev

# terminal 2
python3 -m http.server 8000 -d site
```

Set `API_BASE = "http://127.0.0.1:8787"` in `site/index.html` while testing
locally. Add `http://localhost:8000` to `ALLOWED_ORIGINS` (already present).

## Tests

```bash
cd worker
npm test
```

The suite covers ALTCHA proof-of-work, Turnstile verification, honeypot and
timing rejection, rate limiting, D1 vote deduplication, burst/anomaly
detection, and GraphQL mutation formatting.

## HTTP surface

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/config` | Public Turnstile sitekey and OAuth availability |
| GET | `/api/challenge` | ALTCHA challenge + form timing token |
| GET | `/api/me` | Current session |
| GET | `/auth/github` `/auth/google` | Start OAuth |
| POST | `/auth/logout` | Clear session |
| POST | `/api/proposals` | Submit 5-part proposal |
| POST | `/api/proposals/:n/vote` | Toggle 👍/👎 |
| GET/POST | `/api/proposals/:n/amendments` | List or submit amendment/objection |
| POST | `/api/amendments/:id/vote` | Vote on an amendment comment |
| POST | `/api/proposals/:n/revision` | Reset the 21-day clock after a substantive edit |
| GET | `/api/tally` `/api/tally/:n` | Combined GitHub + D1 tallies, tiers, anomalies |

Mutations require a signed session cookie plus Turnstile, ALTCHA, an empty
honeypot (`website`), and a form token older than `MIN_FORM_MS`.
