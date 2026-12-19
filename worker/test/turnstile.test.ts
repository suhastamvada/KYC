import { describe, expect, it } from "vitest";
import { turnstileBypassAllowed, verifyTurnstileToken } from "../src/turnstile";

describe("Turnstile verification", () => {
  it("accepts a successful siteverify response for an allowed hostname", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ success: true, hostname: "suhastamvada.com", action: "vote" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const result = await verifyTurnstileToken({
      secret: "secret",
      token: "token",
      expectedHostnames: new Set(["suhastamvada.com"]),
      expectedAction: "vote",
      fetchImpl,
    });
    expect(result).toEqual({ ok: true });
  });

  it("fails closed when siteverify reports failure", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const result = await verifyTurnstileToken({
      secret: "secret",
      token: "bad",
      expectedHostnames: new Set(["suhastamvada.com"]),
      fetchImpl,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a hostname that is not on the allowlist", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ success: true, hostname: "evil.example" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const result = await verifyTurnstileToken({
      secret: "secret",
      token: "token",
      expectedHostnames: new Set(["suhastamvada.com"]),
      fetchImpl,
    });
    expect(result).toMatchObject({ ok: false, reason: "hostname_mismatch" });
  });

  it("allows the test bypass only when ENVIRONMENT is test", () => {
    expect(turnstileBypassAllowed({ ENVIRONMENT: "test", TURNSTILE_BYPASS: "1" })).toBe(true);
    expect(turnstileBypassAllowed({ ENVIRONMENT: "production", TURNSTILE_BYPASS: "1" })).toBe(false);
    expect(turnstileBypassAllowed({ ENVIRONMENT: "test", TURNSTILE_BYPASS: "0" })).toBe(false);
  });
});
