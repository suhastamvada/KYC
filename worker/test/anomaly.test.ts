import { describe, expect, it } from "vitest";
import { detectAnomalies, sustainedSupportStatus } from "../src/anomaly";

describe("burst and anomaly detection", () => {
  it("flags a sudden vote spike inside 15 minutes", () => {
    const now = Date.parse("2026-12-19T12:00:00Z");
    const votes = Array.from({ length: 8 }, (_, i) => ({
      created_at: new Date(now - i * 30_000).toISOString(),
      account_created_at: "2020-01-01T00:00:00Z",
      asn: 13335,
    }));
    const flags = detectAnomalies(votes, now);
    expect(flags.some((f) => f.kind === "vote_spike")).toBe(true);
  });

  it("flags a high proportion of brand-new accounts", () => {
    const now = Date.parse("2026-12-19T12:00:00Z");
    const votes = [
      ...Array.from({ length: 4 }, () => ({
        created_at: "2026-12-18T12:00:00Z",
        account_created_at: "2026-12-10T00:00:00Z",
        asn: 1,
      })),
      {
        created_at: "2026-12-18T12:00:00Z",
        account_created_at: "2018-01-01T00:00:00Z",
        asn: 2,
      },
    ];
    const flags = detectAnomalies(votes, now);
    expect(flags.some((f) => f.kind === "new_accounts")).toBe(true);
  });

  it("flags concentrated ASNs", () => {
    const now = Date.parse("2026-12-19T12:00:00Z");
    const votes = Array.from({ length: 6 }, (_, i) => ({
      created_at: "2026-12-01T00:00:00Z",
      account_created_at: "2019-01-01T00:00:00Z",
      asn: i < 4 ? 64500 : 64501,
    }));
    const flags = detectAnomalies(votes, now);
    expect(flags.some((f) => f.kind === "asn_concentration")).toBe(true);
  });
});

describe("21-day sustained support clock", () => {
  it("stays pending before 21 days", () => {
    const status = sustainedSupportStatus({
      createdAt: "2026-12-10T00:00:00Z",
      lastRevisionAt: "2026-12-10T00:00:00Z",
      net: 12,
      now: Date.parse("2026-12-19T00:00:00Z"),
    });
    expect(status.status).toBe("pending");
    expect(status.windowComplete).toBe(false);
  });

  it("resets the clock after a substantive revision", () => {
    const status = sustainedSupportStatus({
      createdAt: "2026-11-01T00:00:00Z",
      lastRevisionAt: "2026-12-15T00:00:00Z",
      net: 12,
      now: Date.parse("2026-12-19T00:00:00Z"),
    });
    expect(status.clockStartedAt).toBe("2026-12-15T00:00:00Z");
    expect(status.status).toBe("pending");
  });

  it("marks sustained support after 21 days of positive net", () => {
    const status = sustainedSupportStatus({
      createdAt: "2026-11-01T00:00:00Z",
      lastRevisionAt: "2026-11-01T00:00:00Z",
      net: 12,
      now: Date.parse("2026-12-19T00:00:00Z"),
    });
    expect(status.status).toBe("sustained");
  });
});
