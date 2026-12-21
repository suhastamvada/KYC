import { decryptSecret, randomHex } from "./crypto";
import { isRepositoryProposalNumber } from "./ids";
import {
  ADD_DISCUSSION_COMMENT_MUTATION,
  ADD_REACTION_MUTATION,
  CREATE_DISCUSSION_MUTATION,
  DISCUSSION_QUERY,
  REMOVE_REACTION_MUTATION,
  REPO_META_QUERY,
  formatAmendmentBody,
  formatProposalBody,
  githubGraphql,
  oppositeVote,
  reactionForVote,
  type GithubDiscussion,
} from "./github";
import { githubAccessToken } from "./oauth";
import type { SessionUser } from "./session";
import { cfMeta } from "./http";

export async function actingGithubToken(env: Env, user: SessionUser): Promise<{ token: string; asUser: boolean }> {
  if (env.GITHUB_MOCK === "1") {
    return { token: "mock", asUser: user.provider === "github" };
  }
  if (user.provider === "github") {
    const token = await githubAccessToken(env, user.encrypted_token);
    if (!token) throw new Error("GitHub session is missing an access token; sign in again");
    return { token, asUser: true };
  }
  if (!env.GITHUB_BOT_TOKEN) throw new Error("KYC bot token is not configured");
  return { token: env.GITHUB_BOT_TOKEN, asUser: false };
}

export async function submitProposal(
  env: Env,
  user: SessionUser,
  request: Request,
  input: { title: string; problem: string; evidence: string; reform: string; tradeoffs: string; affected: string },
) {
  const { token, asUser } = await actingGithubToken(env, user);
  const attribution = asUser ? undefined : `${user.display_name} (Google sign-in, verification_tier=${user.verification_tier})`;
  const body = formatProposalBody({ ...input, attribution });
  const title = input.title.startsWith("[Proposal]") ? input.title : `[Proposal] ${input.title}`;

  let discussion: { id: string; number: number; url: string; title: string; createdAt: string };
  if (env.GITHUB_MOCK === "1") {
    const next = await nextMockNumber(env);
    discussion = {
      id: `D_mock_${next}`,
      number: next,
      url: `https://github.com/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/discussions/${next}`,
      title,
      createdAt: new Date().toISOString(),
    };
  } else {
    const meta = await githubGraphql<{
      repository: { id: string; discussionCategories: { nodes: Array<{ id: string; name: string }> } };
    }>(token, REPO_META_QUERY, {
      owner: env.GITHUB_OWNER,
      name: env.GITHUB_REPO,
      category: env.GITHUB_CATEGORY_NAME,
    });
    const category = meta.repository.discussionCategories.nodes.find((c) => c.name === env.GITHUB_CATEGORY_NAME);
    if (!category) throw new Error(`Discussion category ${env.GITHUB_CATEGORY_NAME} was not found`);
    const created = await githubGraphql<{
      createDiscussion: { discussion: { id: string; number: number; url: string; title: string; createdAt: string } };
    }>(token, CREATE_DISCUSSION_MUTATION, {
      repositoryId: meta.repository.id,
      categoryId: category.id,
      title,
      body,
    });
    discussion = created.createDiscussion.discussion;
  }

  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO proposals (discussion_number, discussion_id, title, author_hash, author_provider, author_display, verification_tier, created_at, last_substantive_revision_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      discussion.number,
      discussion.id,
      discussion.title,
      user.user_hash,
      user.provider,
      user.display_name,
      user.verification_tier,
      discussion.createdAt || now,
      discussion.createdAt || now,
    )
    .run();

  return discussion;
}

export async function castProposalVote(
  env: Env,
  user: SessionUser,
  request: Request,
  discussionNumber: number,
  vote: "up" | "down" | "clear",
) {
  const existing = await env.DB.prepare(
    "SELECT vote FROM votes WHERE discussion_number = ? AND user_hash = ?",
  )
    .bind(discussionNumber, user.user_hash)
    .first<{ vote: "up" | "down" }>();

  const discussionId = await resolveDiscussionId(env, discussionNumber);
  const meta = cfMeta(request);
  const now = new Date().toISOString();
  const syncToGithub = Boolean(discussionId) && user.provider === "github" && env.GITHUB_MOCK !== "1";

  if (syncToGithub && discussionId) {
    const token = await githubAccessToken(env, user.encrypted_token);
    if (!token) throw new Error("GitHub session is missing an access token; sign in again");
    await syncGithubReaction(token, discussionId, existing?.vote ?? null, vote);
  }

  if (vote === "clear" || (existing && existing.vote === vote)) {
    if (existing) {
      await env.DB.prepare("DELETE FROM votes WHERE discussion_number = ? AND user_hash = ?")
        .bind(discussionNumber, user.user_hash)
        .run();
    }
    await logVoteEvent(env, discussionNumber, user, request, null, existing?.vote ?? null);
    return { vote: null };
  }

  const nextVote = vote;
  await env.DB.prepare(
    `INSERT INTO votes (discussion_number, user_hash, vote, provider, verification_tier, account_created_at, asn, as_organization, colo, github_synced, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(discussion_number, user_hash) DO UPDATE SET
       vote = excluded.vote,
       asn = excluded.asn,
       as_organization = excluded.as_organization,
       colo = excluded.colo,
       github_synced = excluded.github_synced,
       updated_at = excluded.updated_at`,
  )
    .bind(
      discussionNumber,
      user.user_hash,
      nextVote,
      user.provider,
      user.verification_tier,
      user.account_created_at,
      meta.asn,
      meta.asOrganization,
      meta.colo,
      syncToGithub ? 1 : 0,
      existing ? now : now,
      now,
    )
    .run();

  await logVoteEvent(env, discussionNumber, user, request, nextVote, existing?.vote ?? null);
  return { vote: nextVote };
}

export async function submitAmendment(
  env: Env,
  user: SessionUser,
  discussionNumber: number,
  input: { kind: "amendment" | "objection"; section: string; body: string },
) {
  const discussionId = await resolveDiscussionId(env, discussionNumber);
  let comment: { id: string | null; url: string; createdAt: string } = {
    id: null,
    url: "",
    createdAt: new Date().toISOString(),
  };

  if (discussionId) {
    const { token, asUser } = await actingGithubToken(env, user);
    const attribution = asUser ? undefined : `${user.display_name} (Google sign-in, verification_tier=${user.verification_tier})`;
    const commentBody = formatAmendmentBody({ ...input, attribution });
    if (env.GITHUB_MOCK !== "1") {
      const created = await githubGraphql<{
        addDiscussionComment: { comment: { id: string; url: string; createdAt: string } };
      }>(token, ADD_DISCUSSION_COMMENT_MUTATION, { discussionId, body: commentBody });
      comment = created.addDiscussionComment.comment;
    } else {
      comment = {
        id: `DC_mock_${randomHex(6)}`,
        url: `https://github.com/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/discussions/${discussionNumber}`,
        createdAt: new Date().toISOString(),
      };
    }
  }

  const id = randomHex(12);
  await env.DB.prepare(
    `INSERT INTO amendments (id, discussion_number, comment_id, comment_url, kind, section, body, author_hash, author_display, author_provider, verification_tier, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      discussionNumber,
      comment.id,
      comment.url,
      input.kind,
      input.section,
      input.body,
      user.user_hash,
      user.display_name,
      user.provider,
      user.verification_tier,
      comment.createdAt,
    )
    .run();

  return { id, commentId: comment.id, url: comment.url };
}

export async function castAmendmentVote(
  env: Env,
  user: SessionUser,
  request: Request,
  amendmentId: string,
  vote: "up" | "down" | "clear",
) {
  const amendment = await env.DB.prepare("SELECT id, comment_id FROM amendments WHERE id = ?")
    .bind(amendmentId)
    .first<{ id: string; comment_id: string | null }>();
  if (!amendment) throw new Error("Amendment not found");

  const existing = await env.DB.prepare(
    "SELECT vote FROM amendment_votes WHERE amendment_id = ? AND user_hash = ?",
  )
    .bind(amendmentId, user.user_hash)
    .first<{ vote: "up" | "down" }>();

  if (user.provider === "github" && amendment.comment_id && env.GITHUB_MOCK !== "1") {
    const token = await githubAccessToken(env, user.encrypted_token);
    if (!token) throw new Error("GitHub session is missing an access token; sign in again");
    await syncGithubReaction(token, amendment.comment_id, existing?.vote ?? null, vote);
  }

  const meta = cfMeta(request);
  const now = new Date().toISOString();

  if (vote === "clear" || (existing && existing.vote === vote)) {
    if (existing) {
      await env.DB.prepare("DELETE FROM amendment_votes WHERE amendment_id = ? AND user_hash = ?")
        .bind(amendmentId, user.user_hash)
        .run();
    }
    return { vote: null };
  }

  await env.DB.prepare(
    `INSERT INTO amendment_votes (amendment_id, user_hash, vote, provider, verification_tier, account_created_at, asn, as_organization, colo, github_synced, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(amendment_id, user_hash) DO UPDATE SET
       vote = excluded.vote, asn = excluded.asn, as_organization = excluded.as_organization,
       colo = excluded.colo, github_synced = excluded.github_synced, updated_at = excluded.updated_at`,
  )
    .bind(
      amendmentId,
      user.user_hash,
      vote,
      user.provider,
      user.verification_tier,
      user.account_created_at,
      meta.asn,
      meta.asOrganization,
      meta.colo,
      user.provider === "github" ? 1 : 0,
      now,
      now,
    )
    .run();

  return { vote };
}

export async function recordRevision(env: Env, user: SessionUser, discussionNumber: number, note?: string) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO proposals (discussion_number, discussion_id, title, author_hash, author_provider, author_display, verification_tier, created_at, last_substantive_revision_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(discussion_number) DO UPDATE SET last_substantive_revision_at = excluded.last_substantive_revision_at`,
  )
    .bind(
      discussionNumber,
      `D_local_${discussionNumber}`,
      `Discussion #${discussionNumber}`,
      user.user_hash,
      user.provider,
      user.display_name,
      user.verification_tier,
      now,
      now,
    )
    .run();
  await env.DB.prepare("INSERT INTO revisions (discussion_number, actor_hash, note, created_at) VALUES (?, ?, ?, ?)")
    .bind(discussionNumber, user.user_hash, note ?? null, now)
    .run();
  return { discussionNumber, lastRevisionAt: now };
}

async function resolveDiscussionId(env: Env, number: number): Promise<string | null> {
  if (isRepositoryProposalNumber(number)) return null;
  const local = await env.DB.prepare("SELECT discussion_id FROM proposals WHERE discussion_number = ?")
    .bind(number)
    .first<{ discussion_id: string }>();
  if (local?.discussion_id) return local.discussion_id;
  if (env.GITHUB_MOCK === "1") return `D_mock_${number}`;
  if (!env.GITHUB_BOT_TOKEN) throw new Error("Cannot resolve discussion id");
  const data = await githubGraphql<{ repository: { discussion: GithubDiscussion | null } }>(
    env.GITHUB_BOT_TOKEN,
    DISCUSSION_QUERY,
    { owner: env.GITHUB_OWNER, name: env.GITHUB_REPO, number },
  );
  return data.repository.discussion?.id ?? null;
}

async function syncGithubReaction(
  token: string,
  subjectId: string,
  previous: "up" | "down" | null,
  next: "up" | "down" | "clear",
) {
  if (previous) {
    await githubGraphql(token, REMOVE_REACTION_MUTATION, {
      subjectId,
      content: reactionForVote(previous),
    });
  }
  if (next === "clear" || next === previous) return;
  await githubGraphql(token, ADD_REACTION_MUTATION, {
    subjectId,
    content: reactionForVote(next),
  });
}

async function logVoteEvent(
  env: Env,
  discussionNumber: number,
  user: SessionUser,
  request: Request,
  vote: "up" | "down" | null,
  previous: "up" | "down" | null,
) {
  const meta = cfMeta(request);
  await env.DB.prepare(
    `INSERT INTO vote_events (discussion_number, user_hash, vote, previous_vote, provider, verification_tier, account_created_at, asn, as_organization, colo, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      discussionNumber,
      user.user_hash,
      vote,
      previous,
      user.provider,
      user.verification_tier,
      user.account_created_at,
      meta.asn,
      meta.asOrganization,
      meta.colo,
      new Date().toISOString(),
    )
    .run();
}

async function nextMockNumber(env: Env): Promise<number> {
  const row = await env.DB.prepare("SELECT MAX(discussion_number) as n FROM proposals").first<{ n: number | null }>();
  return (row?.n ?? 0) + 1;
}

export { decryptSecret, oppositeVote };
