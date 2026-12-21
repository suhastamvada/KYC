import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { mergeProposalLists, normalizeTitle } = require("../site/merge-proposals.js");

const land = {
  id: "land-records",
  number: 9001,
  title: "Tamper-Proof Digital Land Records with Guaranteed Owner Access and Conclusive Title",
  summary: "One record per parcel, with the owner notified of every change.",
  sections: { problem: "Records can be altered.", reform: "Guarantee the title." },
  createdAt: "2026-12-21T00:00:00.000Z",
};

const whistle = {
  id: "whistleblowing",
  number: 9002,
  title: "Financially Incentivized, Protected Whistleblowing for Examination Leaks",
  summary: "Pay and protect people who report a leak in time to stop it.",
  sections: { problem: "Leaks go unreported.", reform: "Reward defection." },
  createdAt: "2026-12-21T00:00:00.000Z",
};

const cbt = {
  title: "Computer based tests (CBT)",
  url: "https://github.com/suhastamvada/KYC/discussions/1",
  number: 1,
  createdAt: "2026-07-23T03:43:27Z",
  lastEditedAt: "2026-07-23T03:43:27Z",
  comments: 0,
  up: 2,
  down: 1,
  net: 1,
  githubUp: 2,
  githubDown: 1,
  googleUp: 0,
  googleDown: 0,
  amendments: { total: 0, amendments: 0, objections: 0 },
  sustainedSupport: null,
  anomalies: [],
};

test("normalizes a proposal prefix and spacing", () => {
  assert.equal(normalizeTitle("  [Proposal]   Land   Records "), "land records");
});

test("appends repository proposals beside GitHub discussions", () => {
  const merged = mergeProposalLists([cbt], { proposals: [land, whistle] });
  assert.deepEqual(merged.map((p) => p.number), [1, 9001, 9002]);
  assert.equal(merged[1].source, "repository");
  assert.equal(merged[1].summary, land.summary);
  assert.equal(merged[1].sections.reform, land.sections.reform);
  assert.equal(merged[0].up, 2);
});

test("drops a static proposal once a discussion uses the same title", () => {
  const discussion = {
    ...cbt,
    number: 14,
    title: "[Proposal] Tamper-Proof Digital Land Records with Guaranteed Owner Access and Conclusive Title",
    url: "https://github.com/suhastamvada/KYC/discussions/14",
    net: 4,
    up: 4,
    down: 0,
  };
  const merged = mergeProposalLists([discussion], { proposals: [land, whistle] });
  assert.deepEqual(merged.map((p) => p.number), [14, 9002]);
  assert.equal(merged[0].staticId, "land-records");
  assert.equal(merged[0].sections.problem, land.sections.problem);
  assert.equal(merged[0].url, discussion.url);
  assert.equal(merged[0].net, 4);
});

test("keeps vote counts already stored for a repository proposal", () => {
  const counted = {
    ...land,
    source: "repository",
    staticId: land.id,
    up: 5,
    down: 2,
    net: 3,
    googleUp: 5,
    googleDown: 2,
    githubUp: 0,
    githubDown: 0,
    comments: 0,
    amendments: { total: 1, amendments: 1, objections: 0 },
    sustainedSupport: null,
    anomalies: [],
    url: "",
    lastEditedAt: land.createdAt,
  };
  const merged = mergeProposalLists([cbt, counted], { proposals: [land] });
  assert.equal(merged.length, 2);
  const kept = merged.find((p) => p.number === 9001);
  assert.equal(kept.up, 5);
  assert.equal(kept.down, 2);
  assert.equal(kept.net, 3);
  assert.equal(kept.amendments.total, 1);
  assert.equal(kept.summary, land.summary);
});

test("keeps repository proposals already in the catalog when the static file is empty", () => {
  const counted = {
    ...land,
    source: "repository",
    staticId: land.id,
    up: 1,
    down: 0,
    net: 1,
    url: "",
    summary: land.summary,
    sections: land.sections,
  };
  const merged = mergeProposalLists([cbt, counted], { proposals: [] });
  assert.deepEqual(merged.map((p) => p.number), [1, 9001]);
  assert.equal(merged.find((p) => p.number === 9001).up, 1);
  assert.equal(merged.find((p) => p.number === 1).title, cbt.title);
});

test("applies worker counts for a repository proposal that is not on GitHub", () => {
  const merged = mergeProposalLists([cbt], { proposals: [land] }, {
    9001: {
      portal: { googleUp: 1, googleDown: 0, countableUp: 2, countableDown: 0 },
      amendments: { total: 0, amendments: 0, objections: 0 },
      sustainedSupport: null,
      anomalies: [],
    },
  });
  const kept = merged.find((p) => p.number === 9001);
  assert.equal(kept.up, 2);
  assert.equal(kept.down, 0);
  assert.equal(kept.net, 2);
  assert.equal(kept.googleUp, 1);
});
