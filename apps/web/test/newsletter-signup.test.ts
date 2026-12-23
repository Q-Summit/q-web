import { describe, expect, it, vi } from "vitest";

import {
  CONSENT_VERSION,
  DEFAULT_NEWSLETTER_API,
  NAME_MAX,
  SIGNUP_COPY,
  challengeUrl,
  fieldForError,
  newsletterApiBase,
  readSignupResponse,
  signupBody,
  signupCopy,
  signupUrl,
  submitSignup,
  successMessage,
  validateSignup,
  type SignupValues,
} from "../src/lib/newsletter-signup";

const valid: SignupValues = {
  email: "alex@example.com",
  name: "",
  consent: true,
  website: "",
};

const options = {
  altcha: "solved-challenge-payload",
  lang: "en" as const,
  source: "/newsletter/",
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("validateSignup", () => {
  it("accepts a complete form", () => {
    expect(validateSignup(valid)).toEqual([]);
    expect(
      validateSignup({ ...valid, name: "Alex", email: "  alex@example.com " }),
    ).toEqual([]);
  });

  it("asks for an email first, then a valid one", () => {
    expect(validateSignup({ ...valid, email: "  " })).toEqual([
      "email_required",
    ]);
    expect(validateSignup({ ...valid, email: "alex@" })).toEqual([
      "invalid_email",
    ]);
    expect(validateSignup({ ...valid, email: "alex example.com" })).toEqual([
      "invalid_email",
    ]);
  });

  it("requires the consent box (never pre-ticked)", () => {
    expect(validateSignup({ ...valid, consent: false })).toEqual([
      "consent_required",
    ]);
  });

  it("caps the first name", () => {
    expect(validateSignup({ ...valid, name: "x".repeat(NAME_MAX) })).toEqual(
      [],
    );
    expect(
      validateSignup({ ...valid, name: "x".repeat(NAME_MAX + 1) }),
    ).toEqual(["name_too_long"]);
  });

  it("lists every error in field order", () => {
    expect(
      validateSignup({
        email: "",
        name: "x".repeat(NAME_MAX + 1),
        consent: false,
        website: "",
      }),
    ).toEqual(["email_required", "name_too_long", "consent_required"]);
  });
});

describe("fieldForError", () => {
  it("puts field errors under their field and the rest in the status line", () => {
    expect(fieldForError("email_required")).toBe("email");
    expect(fieldForError("invalid_email")).toBe("email");
    expect(fieldForError("name_too_long")).toBe("name");
    expect(fieldForError("consent_required")).toBe("consent");
    expect(fieldForError("captcha_failed")).toBeNull();
    expect(fieldForError("rate_limited")).toBeNull();
    expect(fieldForError("network")).toBeNull();
  });
});

describe("signupBody", () => {
  it("matches the endpoint contract", () => {
    expect(signupBody({ ...valid, name: "  Alex " }, options)).toEqual({
      email: "alex@example.com",
      name: "Alex",
      consent: true,
      consent_version: CONSENT_VERSION,
      lang: "en",
      source: "/newsletter/",
      altcha: options.altcha,
      website: "",
    });
  });

  it("leaves an empty name out and passes the honeypot through untouched", () => {
    const body = signupBody({ ...valid, website: "bot" }, options);
    expect(body).not.toHaveProperty("name");
    expect(body.website).toBe("bot");
  });
});

describe("newsletterApiBase", () => {
  it("defaults to the production server", () => {
    expect(newsletterApiBase(undefined)).toBe(DEFAULT_NEWSLETTER_API);
    expect(newsletterApiBase("")).toBe(DEFAULT_NEWSLETTER_API);
  });

  it("takes an absolute http(s) URL and drops trailing slashes", () => {
    expect(newsletterApiBase("http://localhost:9191/")).toBe(
      "http://localhost:9191",
    );
    expect(newsletterApiBase(" https://news.example.org// ")).toBe(
      "https://news.example.org",
    );
  });

  it("ignores values that are not absolute URLs", () => {
    expect(newsletterApiBase("/signup")).toBe(DEFAULT_NEWSLETTER_API);
    expect(newsletterApiBase("newsletter.q-summit.com")).toBe(
      DEFAULT_NEWSLETTER_API,
    );
    expect(newsletterApiBase("javascript:alert(1)")).toBe(
      DEFAULT_NEWSLETTER_API,
    );
  });

  it("builds both endpoint URLs", () => {
    expect(challengeUrl("https://n.example")).toBe(
      "https://n.example/signup/challenge",
    );
    expect(signupUrl("https://n.example")).toBe("https://n.example/signup");
  });
});

describe("readSignupResponse", () => {
  it("treats only an ok body with a 2xx as success", () => {
    expect(
      readSignupResponse(200, { ok: true, status: "check_inbox" }),
    ).toEqual({ ok: true });
    expect(readSignupResponse(200, { ok: false })).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(readSignupResponse(200, null)).toEqual({
      ok: false,
      error: "unavailable",
    });
  });

  it("passes the contract's error codes through", () => {
    for (const error of [
      "invalid_email",
      "consent_required",
      "captcha_failed",
      "invalid_request",
    ] as const) {
      expect(readSignupResponse(400, { ok: false, error })).toEqual({
        ok: false,
        error,
      });
    }
    expect(
      readSignupResponse(429, { ok: false, error: "rate_limited" }),
    ).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect(
      readSignupResponse(503, { ok: false, error: "unavailable" }),
    ).toEqual({
      ok: false,
      error: "unavailable",
    });
  });

  it("maps bodies it does not understand by status", () => {
    expect(readSignupResponse(429, null)).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect(readSignupResponse(403, "<html>")).toEqual({
      ok: false,
      error: "invalid_request",
    });
    expect(readSignupResponse(400, { ok: false, error: "drop_table" })).toEqual(
      {
        ok: false,
        error: "invalid_request",
      },
    );
    expect(readSignupResponse(502, null)).toEqual({
      ok: false,
      error: "unavailable",
    });
  });
});

describe("submitSignup", () => {
  const body = signupBody(valid, options);

  it("POSTs JSON to {base}/signup without asking for credentials", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, { ok: true, status: "check_inbox" }),
    );
    const result = await submitSignup(body, {
      base: "https://n.example",
      fetch: fetchMock as unknown as typeof fetch,
    });
    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://n.example/signup");
    expect(init.method).toBe("POST");
    expect(init).not.toHaveProperty("credentials");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json",
    );
    expect(JSON.parse(String(init.body))).toEqual(body);
  });

  it("returns the server's error", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(400, { ok: false, error: "captcha_failed" }),
    );
    expect(
      await submitSignup(body, {
        base: "https://n.example",
        fetch: fetchMock as unknown as typeof fetch,
      }),
    ).toEqual({ ok: false, error: "captcha_failed" });
  });

  it("survives a body that is not JSON", async () => {
    const fetchMock = vi.fn(
      async () => new Response("Bad gateway", { status: 502 }),
    );
    expect(
      await submitSignup(body, {
        base: "https://n.example",
        fetch: fetchMock as unknown as typeof fetch,
      }),
    ).toEqual({ ok: false, error: "unavailable" });
  });

  it("reports a failed fetch as a network error", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(
      await submitSignup(body, {
        base: "https://n.example",
        fetch: fetchMock as unknown as typeof fetch,
      }),
    ).toEqual({ ok: false, error: "network" });
  });
});

describe("copy", () => {
  it("has a message for every error the form can show", () => {
    const errors = SIGNUP_COPY.en.errors;
    for (const code of [
      "email_required",
      "invalid_email",
      "consent_required",
      "name_too_long",
      "captcha_failed",
      "rate_limited",
      "invalid_request",
      "unavailable",
      "network",
    ] as const) {
      expect(errors[code].length).toBeGreaterThan(0);
    }
  });

  it("states everything the consent needs to say", () => {
    const text = SIGNUP_COPY.en.consentBefore.toLowerCase();
    expect(text).toContain("programme");
    expect(text).toContain("speakers");
    expect(text).toContain("ticket phases");
    expect(text).toContain("confirmation mail");
    expect(text).toContain("unsubscribe any time");
    expect(text).toContain("anonymously");
    expect(SIGNUP_COPY.en.consentLink).toBe("privacy policy");
  });

  it("falls back to English for a language without copy", () => {
    expect(signupCopy("de")).toBe(SIGNUP_COPY.en);
    expect(signupCopy(undefined)).toBe(SIGNUP_COPY.en);
  });

  it("fills the address into the success text", () => {
    expect(successMessage(SIGNUP_COPY.en, " alex@example.com ")).toContain(
      "alex@example.com.",
    );
  });

  it("dates the consent version", () => {
    expect(CONSENT_VERSION).toMatch(/^\d{4}-\d{2}-v\d+$/);
  });
});
