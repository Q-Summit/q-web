/**
 * Newsletter signup (ADR-0011): route, consent wording, copy, validation and
 * the one network call. Pure functions, shared by the page (build time) and
 * the browser (components/newsletter/newsletter.client.ts), and unit tested.
 *
 * The form posts JSON straight from the visitor's browser to the Q-Summit
 * newsletter server (self-hosted listmonk behind its own signup endpoint,
 * repo q-newsletter). That server checks the Altcha proof of work, rate
 * limits, and starts the double opt-in: the visitor gets a confirmation mail
 * and is only subscribed after clicking it. The site itself stores nothing
 * and sets no cookie.
 *
 * Endpoint contract (keep in step with q-newsletter):
 *   GET  {base}/signup/challenge  -> Altcha challenge (v1: algorithm,
 *                                    challenge, maxnumber, salt, signature)
 *   POST {base}/signup            -> JSON body below
 *     200 {"ok":true,"status":"check_inbox"}  (same for new and known
 *         addresses, so the response never reveals who is subscribed)
 *     400 {"ok":false,"error":"invalid_email"|"consent_required"|
 *          "captcha_failed"|"invalid_request"}
 *     429 {"ok":false,"error":"rate_limited"}
 *     502/503 {"ok":false,"error":"unavailable"}
 */
import { isValidEmail } from "./partner-inquiry";

/** The one place the page URL is written; links to the form import this. */
export const NEWSLETTER_PATH = "/newsletter/";

/** The existing privacy policy page of the site. */
export const PRIVACY_POLICY_PATH = "/privacy-policy/";

/** Used when PUBLIC_NEWSLETTER_API is unset (every production build today). */
export const DEFAULT_NEWSLETTER_API = "https://newsletter.q-summit.com";

/**
 * Version of the consent wording below. Sent with every signup and stored by
 * the server next to the subscription, so each consent can be traced to the
 * exact text the visitor saw. Change the wording, bump the version (date
 * plus a counter), in the same edit.
 */
export const CONSENT_VERSION = "2026-12-v1";

/** Longest first name the form takes (the server caps it too). */
export const NAME_MAX = 80;

export type SignupLang = "en" | "de";

/**
 * Every text the form shows, per language. English is the site language;
 * German slots in as a second entry with the same keys (and its own
 * CONSENT_VERSION bump if the consent text is translated).
 */
export const SIGNUP_COPY = {
  en: {
    eyebrow: "Newsletter",
    heading: "Stay in the loop.",
    /** Second line of the headline, in the baby blue (DESIGN.md INQUIRY-1). */
    headingMuted: "Straight to your inbox.",
    intro:
      "Programme highlights, new speakers and ticket phases, straight to your inbox. A few mails a month at most.",
    formTitle: "Newsletter signup",
    perksTitle: "What you get",
    perks: [
      {
        key: "speakers",
        title: "New speakers first",
        copy: "Hear who takes the stage before we post it anywhere else.",
      },
      {
        key: "tickets",
        title: "Every ticket phase",
        copy: "A heads-up before each price step, so you never miss the best one.",
      },
      {
        key: "programme",
        title: "Programme highlights",
        copy: "Keynotes, Qube pitches, workshops and Q\u2011Hack, as they are confirmed.",
      },
    ],
    cadence: "A few mails a month at most. Unsubscribe with one click.",
    emailLabel: "Email",
    emailPlaceholder: "you@example.com",
    nameLabel: "First name",
    optional: "(optional)",
    namePlaceholder: "Alex",
    consentBefore:
      "Yes, send me the Q-Summit newsletter about the programme, speakers and ticket phases. I will get a confirmation mail first and am only subscribed after confirming. I can unsubscribe any time with the link in every mail. Q-Summit counts opens and clicks anonymously, never per person. Details in the",
    consentLink: "privacy policy",
    consentAfter: ".",
    newTab: "(opens in a new tab)",
    submit: "Subscribe",
    submitting: "Subscribing …",
    verifying: "Checking you are human …",
    successTitle: "Check your inbox",
    successBody:
      "We sent a confirmation link to {email}. Click it to finish subscribing. Nothing there? Look in your spam folder.",
    again: "Use another address",
    errors: {
      email_required: "Enter your email address.",
      invalid_email: "Enter a valid email address, like name@example.com.",
      consent_required: "Tick the box to agree to the newsletter.",
      name_too_long: `Keep your first name under ${NAME_MAX} characters.`,
      captcha_failed:
        "The spam check did not pass. Please try again in a moment.",
      rate_limited:
        "Too many attempts from your connection. Please wait a few minutes and try again.",
      invalid_request:
        "Something in the form was not accepted. Please try again.",
      unavailable:
        "The newsletter service is not reachable right now. Please try again later.",
      network:
        "We could not reach the newsletter service. Check your connection and try again.",
    },
  },
} as const;

export type SignupCopy = (typeof SIGNUP_COPY)["en"];

/** Copy for a language; anything not translated yet falls back to English. */
export function signupCopy(lang: string | undefined): SignupCopy {
  return (
    (SIGNUP_COPY as Record<string, SignupCopy>)[lang ?? "en"] ?? SIGNUP_COPY.en
  );
}

/** Errors the server sends (the contract above). */
export type ServerError =
  | "invalid_email"
  | "consent_required"
  | "captcha_failed"
  | "invalid_request"
  | "rate_limited"
  | "unavailable";

/** Every error the form can show: the server's plus the local ones. */
export type SignupError =
  ServerError | "email_required" | "name_too_long" | "network";

const SERVER_ERRORS: readonly ServerError[] = [
  "invalid_email",
  "consent_required",
  "captcha_failed",
  "invalid_request",
  "rate_limited",
  "unavailable",
];

/** The field an error belongs to; the rest show in the form's status line. */
export type SignupField = "email" | "name" | "consent";

export function fieldForError(error: SignupError): SignupField | null {
  switch (error) {
    case "email_required":
    case "invalid_email":
      return "email";
    case "name_too_long":
      return "name";
    case "consent_required":
      return "consent";
    default:
      return null;
  }
}

export interface SignupValues {
  email: string;
  name: string;
  consent: boolean;
  /** Honeypot: hidden from people, bots fill it. Must stay empty. */
  website: string;
}

/**
 * Local checks before any request, in field order (email, name, consent),
 * so the first error is the first field to fix.
 */
export function validateSignup(values: SignupValues): SignupError[] {
  const errors: SignupError[] = [];
  const email = values.email.trim();
  if (!email) errors.push("email_required");
  else if (!isValidEmail(email)) errors.push("invalid_email");
  if (values.name.trim().length > NAME_MAX) errors.push("name_too_long");
  if (!values.consent) errors.push("consent_required");
  return errors;
}

export interface SignupBody {
  email: string;
  name?: string;
  consent: true;
  consent_version: string;
  lang: SignupLang;
  source: string;
  altcha: string;
  website: string;
}

/** The POST body, exactly as the contract names it. Empty name is left out. */
export function signupBody(
  values: SignupValues,
  options: { altcha: string; lang: SignupLang; source: string },
): SignupBody {
  const name = values.name.trim();
  return {
    email: values.email.trim(),
    ...(name ? { name } : {}),
    consent: true,
    consent_version: CONSENT_VERSION,
    lang: options.lang,
    source: options.source,
    altcha: options.altcha,
    website: values.website,
  };
}

/**
 * The API base without a trailing slash. An empty or missing value means the
 * production server; anything that is not an absolute http(s) URL is a
 * configuration mistake and also falls back, so a typo never sends signups
 * to a relative path on the static site.
 */
export function newsletterApiBase(value: string | undefined): string {
  const raw = (value ?? "").trim();
  if (!/^https?:\/\/[^/]+/i.test(raw)) return DEFAULT_NEWSLETTER_API;
  return raw.replace(/\/+$/, "");
}

export function challengeUrl(base: string): string {
  return `${base}/signup/challenge`;
}

export function signupUrl(base: string): string {
  return `${base}/signup`;
}

export type SignupResult = { ok: true } | { ok: false; error: SignupError };

/**
 * Reads the server's answer. A known error code is passed through; a 429 or
 * 5xx without a usable body still maps to its meaning; anything else that is
 * not a success is `invalid_request` (4xx) or `unavailable` (the rest).
 */
export function readSignupResponse(
  status: number,
  body: unknown,
): SignupResult {
  const data =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (status >= 200 && status < 300 && data.ok === true) return { ok: true };
  const code = data.error;
  if (
    typeof code === "string" &&
    (SERVER_ERRORS as readonly string[]).includes(code)
  ) {
    return { ok: false, error: code as ServerError };
  }
  if (status === 429) return { ok: false, error: "rate_limited" };
  if (status >= 400 && status < 500)
    return { ok: false, error: "invalid_request" };
  return { ok: false, error: "unavailable" };
}

/**
 * Sends the signup. No cookies, no credentials: a cross-origin fetch sends
 * none by default (credentials "same-origin"), so the request is a plain CORS
 * POST. A thrown fetch (offline, DNS, blocked) is `network`.
 */
export async function submitSignup(
  body: SignupBody,
  options: { base: string; fetch?: typeof fetch; signal?: AbortSignal },
): Promise<SignupResult> {
  const doFetch = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(signupUrl(options.base), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: options.signal,
    });
  } catch {
    return { ok: false, error: "network" };
  }
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  return readSignupResponse(response.status, parsed);
}

/** Fills `{email}` in the success text (plain text; the page escapes it). */
export function successMessage(copy: SignupCopy, email: string): string {
  return copy.successBody.replace("{email}", email.trim());
}
