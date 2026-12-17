# 0011 · Newsletter signup posts to the Q-Summit newsletter server

- **Status:** Accepted
- **Date:** 2026-12-17
- **Trigger:** Q-Summit runs its own newsletter (self-hosted listmonk on a Q-Summit server, repo `q-newsletter`, sending through Amazon SES in Frankfurt) and wants a signup form in the site's own design, not an embedded third-party form. This is the first form with server logic, one case of the owed "form handling on a static site" decision ([section 9](../architecture/09-architecture-decisions.md)).

## Context

The site is static ([ADR-0001](0001-astro-static-site.md)) and cookieless with no third-party runtime requests ([ADR-0003](0003-posthog-cookieless-analytics.md)). A newsletter signup needs a server: it must check for bots, start a double opt-in (a confirmation mail, subscribed only after the click) and keep a consent record per subscriber. The newsletter server already does all of that, under Q-Summit's own domain at `newsletter.q-summit.com`.

## Considered options

1. **Link to listmonk's hosted signup page**: no code in this repo; but the visitor leaves the site for a page in listmonk's look, and the team asked for a form in the site's design.
2. **Embed listmonk's form markup**: the site's look with little code; but listmonk's form posts a page navigation to listmonk's own result page, so success and errors cannot be shown in place, and the consent wording and version cannot be recorded with the signup.
3. **Custom form posting JSON to a signup endpoint on the newsletter server**: our markup, copy and states, success and errors shown in place, the consent wording versioned and sent with every signup. Con: one small endpoint to run on the newsletter server, and the site depends on its contract.
4. **A Worker route on this site that forwards to listmonk**: same-origin requests; but it adds server logic and a secret (the listmonk API token) to the site's Worker, which today only serves media and the analytics proxy.

## Decision

Option 3. The form is ours (`components/newsletter/`, logic and contract in `lib/newsletter-signup.ts`); the browser posts straight to `{PUBLIC_NEWSLETTER_API}/signup`, default `https://newsletter.q-summit.com`. The newsletter server checks a self-hosted Altcha proof of work, rate limits, and starts listmonk's double opt-in. The site keeps no secret and no server logic, and every request goes to Q-Summit's own host.

## Consequences

- The newsletter server is a first-party dependency of one page: requests go to `newsletter.q-summit.com` (Q-Summit's own server, EU), with no cookies and no credentials. The site's cookieless, no-third-party property ([section 8](../architecture/08-concepts.md)) holds; the privacy policy must name the newsletter processing (server host, the sending service, the double opt-in record, anonymous open and click counts) before the page is indexed and linked publicly.
- The spam check is Altcha (MIT, bundled with the site, loaded only on the newsletter page once the visitor uses the form); no CAPTCHA vendor, no cookie, its interaction signature switched off.
- The endpoint contract lives in `lib/newsletter-signup.ts` and in `q-newsletter`; a change on either side changes both.
- Consent wording is versioned (`CONSENT_VERSION`); changing the text means bumping the version in the same edit, so each stored consent points to the exact wording.
- The page is `noindex` and out of the route table in `lib/llms.ts` until launch; then both change in one PR.
- Unsubscribing needs nothing on the site: every newsletter mail carries listmonk's unsubscribe link and a one-click `List-Unsubscribe` header.
- Revisit if other forms (contact, applications) need a server: they may reuse this pattern (a Q-Summit-hosted endpoint) or the Worker-route option.
