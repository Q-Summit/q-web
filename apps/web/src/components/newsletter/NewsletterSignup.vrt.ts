// VRT variants for the newsletter signup card (ADR-0011). The form is
// static markup until the visitor submits, and the copy comes from
// lib/newsletter-signup.ts, so one variant covers its look: the idle form
// with the unticked consent box. The error, sending and success states are
// set by the script at runtime and covered by test/newsletter-signup.test.ts
// (the logic), not by screenshots. See docs/dev/visual-testing.md.
import NewsletterSignup from "./NewsletterSignup.astro";

export default {
  component: NewsletterSignup,
  variants: {
    default: { id: "vrt-newsletter" },
  },
};
