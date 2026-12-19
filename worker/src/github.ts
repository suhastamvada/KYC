export const CREATE_DISCUSSION_MUTATION = `
mutation($repositoryId: ID!, $categoryId: ID!, $title: String!, $body: String!) {
  createDiscussion(input: {
    repositoryId: $repositoryId
    categoryId: $categoryId
    title: $title
    body: $body
  }) {
    discussion { id number url title createdAt }
  }
}`;

export const ADD_REACTION_MUTATION = `
mutation($subjectId: ID!, $content: ReactionContent!) {
  addReaction(input: { subjectId: $subjectId, content: $content }) {
    reaction { content }
  }
}`;

export const REMOVE_REACTION_MUTATION = `
mutation($subjectId: ID!, $content: ReactionContent!) {
  removeReaction(input: { subjectId: $subjectId, content: $content }) {
    reaction { content }
  }
}`;

export const ADD_DISCUSSION_COMMENT_MUTATION = `
mutation($discussionId: ID!, $body: String!) {
  addDiscussionComment(input: { discussionId: $discussionId, body: $body }) {
    comment { id url createdAt }
  }
}`;

export const REPO_META_QUERY = `
query($owner: String!, $name: String!, $category: String!) {
  repository(owner: $owner, name: $name) {
    id
    discussionCategories(first: 25) {
      nodes { id name }
    }
  }
}`;

export const DISCUSSION_QUERY = `
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    discussion(number: $number) {
      id
      number
      title
      url
      createdAt
      lastEditedAt
      reactionGroups { content reactors { totalCount } }
      comments(first: 50) {
        totalCount
        nodes {
          id
          url
          body
          createdAt
          reactionGroups { content reactors { totalCount } }
        }
      }
    }
  }
}`;

export const VIEWER_REACTION_QUERY = `
query($id: ID!) {
  node(id: $id) {
    ... on Reactable {
      reactions(first: 20, content: THUMBS_UP) { viewerHasReacted }
      down: reactions(first: 20, content: THUMBS_DOWN) { viewerHasReacted }
    }
  }
}`;

export type ReactionContent = "THUMBS_UP" | "THUMBS_DOWN";

export interface GithubDiscussion {
  id: string;
  number: number;
  title: string;
  url: string;
  createdAt: string;
  lastEditedAt?: string | null;
  reactionGroups: Array<{ content: string; reactors: { totalCount: number } }>;
  comments?: {
    totalCount: number;
    nodes: Array<{
      id: string;
      url: string;
      body: string;
      createdAt: string;
      reactionGroups: Array<{ content: string; reactors: { totalCount: number } }>;
    }>;
  };
}

export function reactionForVote(vote: "up" | "down"): ReactionContent {
  return vote === "up" ? "THUMBS_UP" : "THUMBS_DOWN";
}

export function oppositeVote(vote: "up" | "down"): "up" | "down" {
  return vote === "up" ? "down" : "up";
}

export function formatProposalBody(parts: {
  problem: string;
  evidence: string;
  reform: string;
  tradeoffs: string;
  affected: string;
  attribution?: string;
}): string {
  const attribution = parts.attribution
    ? `\n\n---\n_Submitted via the KYC portal by ${parts.attribution}._\n`
    : "";
  return [
    "## Problem",
    parts.problem.trim(),
    "",
    "## Evidence",
    parts.evidence.trim(),
    "",
    "## Proposed reform",
    parts.reform.trim(),
    "",
    "## Tradeoffs and risks",
    parts.tradeoffs.trim(),
    "",
    "## Affected parties",
    parts.affected.trim(),
    attribution,
  ].join("\n");
}

export function formatAmendmentBody(parts: {
  kind: "amendment" | "objection";
  section: string;
  body: string;
  attribution?: string;
}): string {
  const tag = parts.kind === "amendment" ? "[Amendment]" : "[Objection]";
  const attribution = parts.attribution
    ? `\n\n_Posted via the KYC portal by ${parts.attribution}._`
    : "";
  return `${tag} **Section:** ${parts.section}\n\n${parts.body.trim()}${attribution}`;
}

export async function githubGraphql<T>(
  token: string,
  query: string,
  variables: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const response = await fetchImpl("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "kyc-portal",
      Accept: "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = (await response.json()) as { data?: T; errors?: Array<{ message: string }> };
  if (!response.ok || json.errors?.length) {
    const message = json.errors?.map((e) => e.message).join("; ") || `GitHub GraphQL HTTP ${response.status}`;
    throw new Error(message);
  }
  if (!json.data) throw new Error("GitHub GraphQL returned no data");
  return json.data;
}

export function countReaction(
  groups: Array<{ content: string; reactors: { totalCount: number } }> | undefined,
  content: string,
): number {
  const group = groups?.find((g) => g.content === content);
  return group ? group.reactors.totalCount : 0;
}
