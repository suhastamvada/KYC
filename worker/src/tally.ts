import { detectAnomalies, sustainedSupportStatus, type AnomalyFlag } from "./anomaly";
import { isRepositoryProposalNumber } from "./ids";
import {
  DISCUSSION_QUERY,
  countReaction,
  githubGraphql,
  type GithubDiscussion,
} from "./github";

export interface CombinedTally {
  number: number;
  title: string;
  url: string;
  createdAt: string;
  lastRevisionAt: string;
  comments: number;
  github: { up: number; down: number };
  portal: {
    up: number;
    down: number;
    googleUp: number;
    googleDown: number;
    countableUp: number;
    countableDown: number;
  };
  up: number;
  down: number;
  net: number;
  byTier: Record<string, { up: number; down: number }>;
  byProvider: Record<string, { up: number; down: number }>;
  amendments: { total: number; amendments: number; objections: number };
  sustainedSupport: ReturnType<typeof sustainedSupportStatus>;
  anomalies: AnomalyFlag[];
}

export async function buildTally(env: Env, discussionNumber?: number): Promise<CombinedTally[]> {
  const proposals = discussionNumber
    ? await env.DB.prepare("SELECT * FROM proposals WHERE discussion_number = ?")
        .bind(discussionNumber)
        .all<ProposalRow>()
    : await env.DB.prepare("SELECT * FROM proposals ORDER BY discussion_number DESC").all<ProposalRow>();

  const numbers = new Set<number>((proposals.results ?? []).map((p) => p.discussion_number));
  if (!discussionNumber) {
    const voted = await env.DB.prepare("SELECT DISTINCT discussion_number FROM votes").all<{ discussion_number: number }>();
    for (const row of voted.results ?? []) numbers.add(row.discussion_number);
  }

  // Always include GitHub discussion #1-style lookups when a number is requested
  // even if the proposal was opened on GitHub rather than the portal.
  if (discussionNumber) numbers.add(discussionNumber);

  const out: CombinedTally[] = [];
  for (const number of [...numbers].sort((a, b) => b - a)) {
    const local = (proposals.results ?? []).find((p) => p.discussion_number === number);
    out.push(await tallyOne(env, number, local));
  }
  return out;
}

async function tallyOne(env: Env, number: number, local?: ProposalRow): Promise<CombinedTally> {
  const repositoryHosted = isRepositoryProposalNumber(number);
  let discussion: GithubDiscussion | null = null;
  if (!repositoryHosted && env.GITHUB_BOT_TOKEN && env.GITHUB_MOCK !== "1") {
    try {
      const data = await githubGraphql<{ repository: { discussion: GithubDiscussion | null } }>(
        env.GITHUB_BOT_TOKEN,
        DISCUSSION_QUERY,
        { owner: env.GITHUB_OWNER, name: env.GITHUB_REPO, number },
      );
      discussion = data.repository.discussion;
    } catch (err) {
      console.error(JSON.stringify({ message: "github tally fetch failed", number, error: String(err) }));
    }
  }

  const githubUp = discussion ? countReaction(discussion.reactionGroups, "THUMBS_UP") : 0;
  const githubDown = discussion ? countReaction(discussion.reactionGroups, "THUMBS_DOWN") : 0;

  const votes = await env.DB.prepare(
    `SELECT vote, provider, verification_tier, account_created_at, asn, created_at, github_synced
     FROM votes WHERE discussion_number = ?`,
  )
    .bind(number)
    .all<VoteRow>();

  const portalVotes = votes.results ?? [];
  const googleVotes = portalVotes.filter((v) => v.provider === "google");
  const googleUp = googleVotes.filter((v) => v.vote === "up").length;
  const googleDown = googleVotes.filter((v) => v.vote === "down").length;
  const unsyncedGithub = portalVotes.filter((v) => v.provider === "github" && !v.github_synced);
  const unsyncedGithubUp = unsyncedGithub.filter((v) => v.vote === "up").length;
  const unsyncedGithubDown = unsyncedGithub.filter((v) => v.vote === "down").length;

  // GitHub reaction counts already include votes the portal synced for that
  // GitHub user. Google votes, and GitHub votes that could not be synced
  // because the proposal has no Discussion, are counted from D1.
  const countableUp = googleUp + unsyncedGithubUp;
  const countableDown = googleDown + unsyncedGithubDown;
  const up = githubUp + countableUp;
  const down = githubDown + countableDown;

  const byTier: CombinedTally["byTier"] = {};
  const byProvider: CombinedTally["byProvider"] = {};
  for (const vote of portalVotes) {
    bump(byTier, vote.verification_tier || "oauth", vote.vote);
    bump(byProvider, vote.provider, vote.vote);
  }

  const amendments = await env.DB.prepare(
    "SELECT kind, COUNT(*) as n FROM amendments WHERE discussion_number = ? GROUP BY kind",
  )
    .bind(number)
    .all<{ kind: string; n: number }>();
  const amendmentCount = amendments.results?.find((r) => r.kind === "amendment")?.n ?? 0;
  const objectionCount = amendments.results?.find((r) => r.kind === "objection")?.n ?? 0;

  const createdAt = discussion?.createdAt || local?.created_at || new Date().toISOString();
  const lastRevisionAt =
    local?.last_substantive_revision_at || discussion?.lastEditedAt || createdAt;

  const anomalies = detectAnomalies(
    portalVotes.map((v) => ({
      created_at: v.created_at,
      account_created_at: v.account_created_at,
      asn: v.asn,
    })),
  );

  return {
    number,
    title: discussion?.title || local?.title || (repositoryHosted ? `Proposal ${number}` : `Discussion #${number}`),
    url: discussion?.url || (repositoryHosted ? "" : `https://github.com/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/discussions/${number}`),
    createdAt,
    lastRevisionAt,
    comments: discussion?.comments?.totalCount ?? 0,
    github: { up: githubUp, down: githubDown },
    portal: {
      up: portalVotes.filter((v) => v.vote === "up").length,
      down: portalVotes.filter((v) => v.vote === "down").length,
      googleUp,
      googleDown,
      countableUp,
      countableDown,
    },
    up,
    down,
    net: up - down,
    byTier,
    byProvider,
    amendments: {
      total: amendmentCount + objectionCount,
      amendments: amendmentCount,
      objections: objectionCount,
    },
    sustainedSupport: sustainedSupportStatus({ createdAt, lastRevisionAt, net: up - down }),
    anomalies,
  };
}

function bump(map: Record<string, { up: number; down: number }>, key: string, vote: string) {
  if (!map[key]) map[key] = { up: 0, down: 0 };
  if (vote === "up") map[key].up += 1;
  else map[key].down += 1;
}

interface ProposalRow {
  discussion_number: number;
  discussion_id: string;
  title: string;
  created_at: string;
  last_substantive_revision_at: string;
}

interface VoteRow {
  vote: "up" | "down";
  provider: string;
  verification_tier: string;
  account_created_at: string | null;
  asn: number | null;
  created_at: string;
  github_synced: number;
}
