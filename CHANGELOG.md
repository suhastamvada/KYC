# Changelog

All merges into the Draft, deferrals, closures, and governance changes are
recorded here with reasoning.

## Unreleased — on-site portal (pilot)
- Adds an optional Cloudflare Worker + D1 API so citizens can submit
  proposals, cast 👍/👎 votes, and file structured amendments from
  suhastamvada.com after GitHub or Google sign-in.
- GitHub Discussions, `draft/`, and this changelog remain the public record.
- Anon Aadhaar stays paused; the data model includes `verification_tier`
  for a later rollout.
- Vote tallies now append snapshots to `data/vote-history.json` so the
  21-day sustained-support rule can be checked.

## v0.1 — Launch
- Draft initialized with preamble and Chapter 01 (Examination Integrity)
  containing three seed sections placed by the maintainer to demonstrate
  format. Seeds carry no special status.
- 22 Jul 2026: seed markers removed from the draft text for public launch;
  the three Chapter 01 sections remain maintainer-placed and open to
  amendment or removal through the normal proposal process.
