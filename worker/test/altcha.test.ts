import { describe, expect, it } from "vitest";
import { createAltchaChallenge, solveAltchaChallenge, verifyAltchaPayload } from "../src/altcha";

describe("ALTCHA proof of work", () => {
  it("creates a challenge that a solver can satisfy and the server accepts", async () => {
    const challenge = await createAltchaChallenge("hmac-key", 2000, Math.floor(Date.now() / 1000) + 600);
    expect(challenge.algorithm).toBe("SHA-256");
    const payload = await solveAltchaChallenge(challenge);
    const result = await verifyAltchaPayload("hmac-key", payload);
    expect(result).toEqual({ ok: true, challenge: challenge.challenge });
  });

  it("rejects a tampered solution", async () => {
    const challenge = await createAltchaChallenge("hmac-key", 500, Math.floor(Date.now() / 1000) + 600);
    const payload = JSON.parse(atob(await solveAltchaChallenge(challenge)));
    payload.number = payload.number + 1;
    const result = await verifyAltchaPayload("hmac-key", btoa(JSON.stringify(payload)));
    expect(result.ok).toBe(false);
  });

  it("rejects an expired challenge", async () => {
    const challenge = await createAltchaChallenge("hmac-key", 500, Math.floor(Date.now() / 1000) - 10);
    const payload = await solveAltchaChallenge(challenge);
    const result = await verifyAltchaPayload("hmac-key", payload);
    expect(result).toMatchObject({ ok: false, reason: "expired" });
  });
});
