export interface VoteSample {
  created_at: string;
  account_created_at: string | null;
  asn: number | null;
}

export interface AnomalyFlag {
  kind: "vote_spike" | "new_accounts" | "asn_concentration";
  detail: string;
}

const SPIKE_WINDOW_MS = 15 * 60 * 1000;
const SPIKE_THRESHOLD = 8;
const NEW_ACCOUNT_DAYS = 30;
const NEW_ACCOUNT_RATIO = 0.5;
const ASN_RATIO = 0.4;
const MIN_SAMPLE = 5;

export function detectAnomalies(votes: VoteSample[], now = Date.now()): AnomalyFlag[] {
  const flags: AnomalyFlag[] = [];
  const recent = votes.filter((v) => now - Date.parse(v.created_at) <= SPIKE_WINDOW_MS);
  if (recent.length >= SPIKE_THRESHOLD) {
    flags.push({
      kind: "vote_spike",
      detail: `${recent.length} votes recorded in the last 15 minutes`,
    });
  }

  if (votes.length >= MIN_SAMPLE) {
    const withAge = votes.filter((v) => v.account_created_at);
    if (withAge.length >= MIN_SAMPLE) {
      const young = withAge.filter((v) => {
        const ageDays = (now - Date.parse(v.account_created_at as string)) / 86_400_000;
        return ageDays < NEW_ACCOUNT_DAYS;
      });
      const ratio = young.length / withAge.length;
      if (ratio >= NEW_ACCOUNT_RATIO) {
        flags.push({
          kind: "new_accounts",
          detail: `${Math.round(ratio * 100)}% of attributable votes are from accounts younger than ${NEW_ACCOUNT_DAYS} days`,
        });
      }
    }

    const asnCounts = new Map<number, number>();
    for (const vote of votes) {
      if (vote.asn == null) continue;
      asnCounts.set(vote.asn, (asnCounts.get(vote.asn) ?? 0) + 1);
    }
    const counted = [...asnCounts.values()].reduce((a, b) => a + b, 0);
    if (counted >= MIN_SAMPLE) {
      for (const [asn, n] of asnCounts) {
        const ratio = n / counted;
        if (ratio >= ASN_RATIO) {
          flags.push({
            kind: "asn_concentration",
            detail: `ASN ${asn} accounts for ${Math.round(ratio * 100)}% of logged votes`,
          });
        }
      }
    }
  }

  return flags;
}

export function sustainedSupportStatus(opts: {
  createdAt: string;
  lastRevisionAt: string;
  net: number;
  now?: number;
}): {
  clockStartedAt: string;
  daysElapsed: number;
  requiredDays: number;
  windowComplete: boolean;
  netPositive: boolean;
  status: "pending" | "sustained" | "not_supported";
} {
  const now = opts.now ?? Date.now();
  const clockStartedAt =
    Date.parse(opts.lastRevisionAt) > Date.parse(opts.createdAt) ? opts.lastRevisionAt : opts.createdAt;
  const daysElapsed = Math.max(0, (now - Date.parse(clockStartedAt)) / 86_400_000);
  const windowComplete = daysElapsed >= 21;
  const netPositive = opts.net > 0;
  let status: "pending" | "sustained" | "not_supported" = "pending";
  if (windowComplete && netPositive) status = "sustained";
  else if (windowComplete && !netPositive) status = "not_supported";
  return {
    clockStartedAt,
    daysElapsed: Math.round(daysElapsed * 10) / 10,
    requiredDays: 21,
    windowComplete,
    netPositive,
    status,
  };
}
