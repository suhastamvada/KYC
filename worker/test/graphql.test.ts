import { describe, expect, it } from "vitest";
import {
  ADD_DISCUSSION_COMMENT_MUTATION,
  ADD_REACTION_MUTATION,
  CREATE_DISCUSSION_MUTATION,
  REMOVE_REACTION_MUTATION,
  formatAmendmentBody,
  formatProposalBody,
  reactionForVote,
} from "../src/github";

describe("GraphQL mutation formatting", () => {
  it("formats createDiscussion with repository, category, title, and body variables", () => {
    expect(CREATE_DISCUSSION_MUTATION).toContain("createDiscussion");
    expect(CREATE_DISCUSSION_MUTATION).toContain("$repositoryId: ID!");
    expect(CREATE_DISCUSSION_MUTATION).toContain("$categoryId: ID!");
    expect(CREATE_DISCUSSION_MUTATION).toContain("$title: String!");
    expect(CREATE_DISCUSSION_MUTATION).toContain("$body: String!");
  });

  it("formats addReaction and removeReaction for thumbs up/down", () => {
    expect(ADD_REACTION_MUTATION).toContain("addReaction");
    expect(REMOVE_REACTION_MUTATION).toContain("removeReaction");
    expect(reactionForVote("up")).toBe("THUMBS_UP");
    expect(reactionForVote("down")).toBe("THUMBS_DOWN");
  });

  it("formats addDiscussionComment for amendment replies", () => {
    expect(ADD_DISCUSSION_COMMENT_MUTATION).toContain("addDiscussionComment");
    expect(ADD_DISCUSSION_COMMENT_MUTATION).toContain("$discussionId: ID!");
  });

  it("builds the five-part proposal body and Google attribution", () => {
    const body = formatProposalBody({
      problem: "Leaks",
      evidence: "Court filing",
      reform: "CBT with audits",
      tradeoffs: "Cost",
      affected: "Candidates",
      attribution: "Ada (Google sign-in, verification_tier=oauth)",
    });
    expect(body).toContain("## Problem");
    expect(body).toContain("## Evidence");
    expect(body).toContain("## Proposed reform");
    expect(body).toContain("## Tradeoffs and risks");
    expect(body).toContain("## Affected parties");
    expect(body).toContain("Ada (Google sign-in");
  });

  it("prefixes amendment and objection comments with the section", () => {
    expect(formatAmendmentBody({ kind: "amendment", section: "evidence", body: "Add the 2024 audit." })).toMatch(
      /^\[Amendment\] \*\*Section:\*\* evidence/,
    );
    expect(formatAmendmentBody({ kind: "objection", section: "problem", body: "The cited figure is wrong." })).toMatch(
      /^\[Objection\] \*\*Section:\*\* problem/,
    );
  });
});
