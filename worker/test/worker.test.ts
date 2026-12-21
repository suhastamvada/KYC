import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { envFetch, freshMutationFields, seedUser, setupDb } from "./helpers";

describe("Worker mutations", () => {
  beforeEach(async () => {
    await setupDb();
    await env.DB.prepare("DELETE FROM amendment_votes").run();
    await env.DB.prepare("DELETE FROM amendments").run();
    await env.DB.prepare("DELETE FROM vote_events").run();
    await env.DB.prepare("DELETE FROM votes").run();
    await env.DB.prepare("DELETE FROM proposals").run();
    await env.DB.prepare("DELETE FROM sessions").run();
    await env.DB.prepare("DELETE FROM users").run();
    await env.DB.prepare("DELETE FROM form_tokens").run();
    await env.DB.prepare("DELETE FROM altcha_used").run();
    await env.DB.prepare("DELETE FROM rate_limits").run();
  });

  it("rejects a filled honeypot", async () => {
    const cookie = await seedUser({ userHash: "u1", provider: "google", displayName: "Ada" });
    const fields = await freshMutationFields();
    const res = await envFetch("/api/proposals/1/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `kyc_session=${cookie}` },
      body: JSON.stringify({ vote: "up", website: "http://spam.test", ...fields, turnstileToken: "x" }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ reason: "honeypot" });
  });

  it("rejects a form submitted faster than the minimum fill duration", async () => {
    const cookie = await seedUser({ userHash: "u1", provider: "google", displayName: "Ada" });
    const challengeRes = await envFetch("/api/challenge");
    const challenge = await challengeRes.json() as { formToken: string; algorithm: "SHA-256"; challenge: string; maxnumber: number; salt: string; signature: string };
    const { solveAltchaChallenge } = await import("../src/altcha");
    const altcha = await solveAltchaChallenge(challenge);
    const res = await envFetch("/api/proposals/1/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `kyc_session=${cookie}` },
      body: JSON.stringify({ vote: "up", website: "", altcha, formToken: challenge.formToken, turnstileToken: "x" }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ reason: "form_too_fast" });
  });

  it("enforces one Google vote per user per proposal and toggles cleanly", async () => {
    const cookie = await seedUser({ userHash: "g1", provider: "google", displayName: "Ada" });
    await env.DB.prepare(
      `INSERT INTO proposals (discussion_number, discussion_id, title, author_hash, author_provider, author_display, verification_tier, created_at, last_substantive_revision_at)
       VALUES (1, 'D_mock_1', 'CBT', 'g1', 'google', 'Ada', 'oauth', ?, ?)`,
    )
      .bind(new Date().toISOString(), new Date().toISOString())
      .run();

    const first = await vote(cookie, "up");
    expect(first.status).toBe(200);
    const second = await vote(cookie, "up");
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ vote: null });

    const rows = await env.DB.prepare("SELECT vote FROM votes WHERE discussion_number = 1 AND user_hash = 'g1'").all();
    expect(rows.results?.length ?? 0).toBe(0);

    const down = await vote(cookie, "down");
    expect(down.status).toBe(200);
    const stored = await env.DB.prepare("SELECT vote FROM votes WHERE user_hash = 'g1'").first<{ vote: string }>();
    expect(stored?.vote).toBe("down");
    const count = await env.DB.prepare("SELECT COUNT(*) as n FROM votes WHERE discussion_number = 1").first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it("rate-limits repeated mutations from the same user", async () => {
    const cookie = await seedUser({ userHash: "g1", provider: "google", displayName: "Ada" });
    let lastStatus = 0;
    for (let i = 0; i < 6; i++) {
      const fields = await freshMutationFields();
      const res = await envFetch("/api/proposals/1/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `kyc_session=${cookie}` },
        body: JSON.stringify({ vote: "up", website: "", ...fields, turnstileToken: "x" }),
      });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });

  it("creates a mocked GitHub discussion from the five-part template", async () => {
    const cookie = await seedUser({ userHash: "gh1", provider: "github", displayName: "octocat" });
    const fields = await freshMutationFields();
    const res = await envFetch("/api/proposals", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `kyc_session=${cookie}` },
      body: JSON.stringify({
        title: "Computer based tests",
        problem: "Paper leaks",
        evidence: "Court records",
        reform: "Move to CBT",
        tradeoffs: "Device access",
        affected: "Candidates",
        website: "",
        ...fields,
        turnstileToken: "x",
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { discussion: { number: number } };
    expect(body.discussion.number).toBeGreaterThan(0);
    const row = await env.DB.prepare("SELECT verification_tier, author_provider FROM proposals WHERE discussion_number = ?")
      .bind(body.discussion.number)
      .first<{ verification_tier: string; author_provider: string }>();
    expect(row?.verification_tier).toBe("oauth");
    expect(row?.author_provider).toBe("github");
  });

  it("posts a structured amendment and records a substantive revision", async () => {
    const cookie = await seedUser({ userHash: "g1", provider: "google", displayName: "Ada" });
    await env.DB.prepare(
      `INSERT INTO proposals (discussion_number, discussion_id, title, author_hash, author_provider, author_display, verification_tier, created_at, last_substantive_revision_at)
       VALUES (1, 'D_mock_1', 'CBT', 'g1', 'google', 'Ada', 'oauth', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')`,
    ).run();

    const fields = await freshMutationFields();
    const amend = await envFetch("/api/proposals/1/amendments", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `kyc_session=${cookie}` },
      body: JSON.stringify({
        kind: "objection",
        section: "evidence",
        body: "The cited table does not include 2025 figures.",
        website: "",
        ...fields,
        turnstileToken: "x",
      }),
    });
    expect(amend.status).toBe(200);

    const revFields = await freshMutationFields();
    const rev = await envFetch("/api/proposals/1/revision", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `kyc_session=${cookie}` },
      body: JSON.stringify({ note: "Author updated evidence", website: "", ...revFields, turnstileToken: "x" }),
    });
    expect(rev.status).toBe(200);
    const proposal = await env.DB.prepare("SELECT last_substantive_revision_at FROM proposals WHERE discussion_number = 1").first<{
      last_substantive_revision_at: string;
    }>();
    expect(proposal?.last_substantive_revision_at).not.toBe("2026-11-01T00:00:00Z");
  });

  it("surfaces anomalies on the public tally", async () => {
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO proposals (discussion_number, discussion_id, title, author_hash, author_provider, author_display, verification_tier, created_at, last_substantive_revision_at)
       VALUES (1, 'D_mock_1', 'CBT', 'g1', 'google', 'Ada', 'oauth', ?, ?)`,
    )
      .bind(new Date(now - 30 * 86400000).toISOString(), new Date(now - 30 * 86400000).toISOString())
      .run();
    for (let i = 0; i < 8; i++) {
      await env.DB.prepare(
        `INSERT INTO votes (discussion_number, user_hash, vote, provider, verification_tier, account_created_at, asn, as_organization, colo, github_synced, created_at, updated_at)
         VALUES (1, ?, 'up', 'google', 'oauth', '2026-12-01T00:00:00Z', 64500, 'Example Hosting', 'SJC', 0, ?, ?)`,
      )
        .bind(`u${i}`, new Date(now - i * 1000).toISOString(), new Date(now - i * 1000).toISOString())
        .run();
    }
    const res = await envFetch("/api/tally/1");
    expect(res.status).toBe(200);
    const body = await res.json() as { proposal: { anomalies: Array<{ kind: string }>; sustainedSupport: { status: string } } };
    expect(body.proposal.anomalies.length).toBeGreaterThan(0);
    expect(body.proposal.sustainedSupport.status).toBe("sustained");
  });

  it("records votes and amendments for a repository proposal without a GitHub discussion", async () => {
    const google = await seedUser({ userHash: "g-repo", provider: "google", displayName: "Ada" });
    const github = await seedUser({ userHash: "gh-repo", provider: "github", displayName: "octo" });

    const googleVote = await vote(google, "up", 9001);
    expect(googleVote.status).toBe(200);
    const githubVote = await vote(github, "down", 9001);
    expect(githubVote.status).toBe(200);

    const stored = await env.DB.prepare(
      "SELECT provider, vote, github_synced FROM votes WHERE discussion_number = 9001 ORDER BY provider",
    ).all<{ provider: string; vote: string; github_synced: number }>();
    expect(stored.results).toEqual([
      { provider: "github", vote: "down", github_synced: 0 },
      { provider: "google", vote: "up", github_synced: 0 },
    ]);

    const fields = await freshMutationFields();
    const amend = await envFetch("/api/proposals/9001/amendments", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `kyc_session=${google}` },
      body: JSON.stringify({
        kind: "amendment",
        section: "reform",
        body: "Keep an offline appeal path.",
        website: "",
        ...fields,
        turnstileToken: "x",
      }),
    });
    expect(amend.status).toBe(200);
    const amendment = await amend.json() as { amendment: { url: string; commentId: string | null } };
    expect(amendment.amendment.url).toBe("");
    expect(amendment.amendment.commentId).toBeNull();

    const tally = await envFetch("/api/tally/9001");
    expect(tally.status).toBe(200);
    const body = await tally.json() as {
      proposal: { up: number; down: number; url: string; portal: { countableUp: number; countableDown: number } };
    };
    expect(body.proposal.up).toBe(1);
    expect(body.proposal.down).toBe(1);
    expect(body.proposal.url).toBe("");
    expect(body.proposal.portal.countableUp).toBe(1);
    expect(body.proposal.portal.countableDown).toBe(1);

    const discussion = await vote(google, "up", 1);
    expect(discussion.status).toBe(200);
  });
});

async function vote(cookie: string, direction: "up" | "down", number = 1) {
  const fields = await freshMutationFields();
  return envFetch(`/api/proposals/${number}/vote`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: `kyc_session=${cookie}` },
    body: JSON.stringify({ vote: direction, website: "", ...fields, turnstileToken: "x" }),
  });
}
