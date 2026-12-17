/**
 * Newsletter signup behavior (ADR-0011). Small and dependency free apart
 * from the Altcha widget, which is bundled with the site (no CDN) and only
 * loaded once the visitor starts using the form.
 *
 *   - Submit validates locally first, writes each error under its field and
 *     focuses the first invalid field.
 *   - Then the invisible Altcha widget fetches a challenge from the
 *     newsletter server and solves it in Web Workers. Its human interaction
 *     signature is off: the widget records no pointer or scroll events.
 *   - The signup is one JSON POST without credentials (lib/newsletter-signup,
 *     submitSignup). Success swaps the form for the "check your inbox" panel
 *     and moves focus there; "Use another address" brings the form back.
 *
 * No cookie, no storage, no analytics event. Each Altcha payload is used
 * once: after any answer from the server the widget is reset.
 */
import {
  challengeUrl,
  fieldForError,
  newsletterApiBase,
  signupBody,
  signupCopy,
  submitSignup,
  successMessage,
  validateSignup,
  type SignupError,
  type SignupField,
  type SignupLang,
  type SignupValues,
} from "../../lib/newsletter-signup";

const API_BASE = newsletterApiBase(import.meta.env.PUBLIC_NEWSLETTER_API);

interface AltchaWidget extends HTMLElement {
  configure: (config: Record<string, unknown>) => Promise<void>;
  verify: () => Promise<{ payload: string } | null>;
  reset: () => void;
}

let altchaModule: Promise<unknown> | null = null;

/** Loads the widget code once per page, on first use of any form. */
function loadAltcha(): Promise<unknown> {
  altchaModule ??= import("altcha").then(() => {
    // Page-wide defaults, set before any widget mounts: no attribution, no
    // logo (the widget is invisible anyway) and no interaction signature.
    const global = (
      globalThis as unknown as {
        $altcha?: {
          defaults: { set: (value: Record<string, unknown>) => void };
        };
      }
    ).$altcha;
    global?.defaults.set({
      hideFooter: true,
      hideLogo: true,
      humanInteractionSignature: false,
    });
  });
  return altchaModule;
}

function readValues(form: HTMLFormElement): SignupValues {
  const data = new FormData(form);
  const text = (name: string) => String(data.get(name) ?? "");
  return {
    email: text("email"),
    name: text("name"),
    consent: data.get("consent") !== null,
    website: text("website"),
  };
}

function init(root: HTMLElement) {
  const form = root.querySelector<HTMLFormElement>("[data-newsletter-form]");
  const success = root.querySelector<HTMLElement>("[data-success]");
  const successText = root.querySelector<HTMLElement>("[data-success-text]");
  const status = root.querySelector<HTMLElement>("[data-status]");
  const submit = root.querySelector<HTMLButtonElement>("[data-submit]");
  const submitLabel = root.querySelector<HTMLElement>("[data-submit-label]");
  const again = root.querySelector<HTMLButtonElement>("[data-again]");
  const captchaHost = root.querySelector<HTMLElement>("[data-captcha-host]");
  // What leaves on success: the whole card body (panel and form), or just
  // the form where there is no wrapper.
  const body = root.querySelector<HTMLElement>("[data-signup-body]") ?? form;
  if (
    !form ||
    !body ||
    !success ||
    !successText ||
    !status ||
    !submit ||
    !submitLabel ||
    !captchaHost
  ) {
    return;
  }

  const lang = (form.dataset.lang === "de" ? "de" : "en") as SignupLang;
  const copy = signupCopy(lang);
  let busy = false;
  let widget: AltchaWidget | null = null;
  let widgetError: Error | null = null;

  // The noscript notice is moot once this runs.
  status.textContent = "";

  async function getWidget(): Promise<AltchaWidget> {
    await loadAltcha();
    if (widget) return widget;
    const el = document.createElement("altcha-widget") as AltchaWidget;
    el.setAttribute("challenge", challengeUrl(API_BASE));
    el.setAttribute("display", "invisible");
    el.setAttribute("auto", "off");
    el.setAttribute("name", "altcha");
    captchaHost!.append(el);
    await customElements.whenDefined("altcha-widget");
    await el.configure({
      formatError: (error: Error) => {
        widgetError = error;
        return null;
      },
    });
    widget = el;
    return el;
  }

  function setStatus(text: string, tone: "info" | "error" = "info") {
    status!.textContent = text;
    if (tone === "error") status!.dataset.tone = "error";
    else delete status!.dataset.tone;
  }

  function fieldParts(field: SignupField) {
    const wrap = form!.querySelector<HTMLElement>(`[data-field="${field}"]`);
    const error = wrap?.querySelector<HTMLElement>("[data-error]") ?? null;
    return {
      wrap,
      input: wrap?.querySelector<HTMLInputElement>("input") ?? null,
      error,
      // The message goes into its text slot, next to the error mark.
      errorText:
        error?.querySelector<HTMLElement>("[data-error-text]") ?? error,
    };
  }

  function clearErrors() {
    for (const field of ["email", "name", "consent"] as const) {
      const { wrap, input, error, errorText } = fieldParts(field);
      wrap?.classList.remove("has-error");
      input?.removeAttribute("aria-invalid");
      if (error && errorText) {
        error.hidden = true;
        errorText.textContent = "";
      }
    }
    setStatus("");
  }

  /** Shows errors; returns true when one of them belongs to a field. */
  function showErrors(errors: SignupError[]): boolean {
    let first: HTMLInputElement | null = null;
    for (const code of errors) {
      const field = fieldForError(code);
      const message = copy.errors[code];
      if (!field) {
        setStatus(message, "error");
        continue;
      }
      const { wrap, input, error, errorText } = fieldParts(field);
      wrap?.classList.add("has-error");
      if (error && errorText && error.hidden) {
        errorText.textContent = message;
        error.hidden = false;
      }
      input?.setAttribute("aria-invalid", "true");
      first ??= input;
    }
    first?.focus();
    return first !== null;
  }

  function setBusy(next: boolean, label: string = copy.submit) {
    busy = next;
    submit!.disabled = next;
    submit!.setAttribute("aria-busy", String(next));
    submitLabel!.textContent = next ? label : copy.submit;
  }

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    clearErrors();

    const values = readValues(form!);
    const local = validateSignup(values);
    if (local.length) {
      showErrors(local);
      return;
    }

    setBusy(true, copy.verifying);
    setStatus(copy.verifying);
    let payload: string | null = null;
    try {
      widgetError = null;
      const w = await getWidget();
      payload = (await w.verify())?.payload ?? null;
    } catch (error) {
      widgetError = error instanceof Error ? error : new Error(String(error));
    }
    if (!payload) {
      setBusy(false);
      // A failed challenge request means the server is unreachable, not
      // that the visitor failed the check.
      const code: SignupError =
        widgetError?.name === "RequestError" || !navigator.onLine
          ? "network"
          : "captcha_failed";
      widget?.reset();
      showErrors([code]);
      return;
    }

    setBusy(true, copy.submitting);
    setStatus(copy.submitting);
    const result = await submitSignup(
      signupBody(values, {
        altcha: payload,
        lang,
        source: window.location.pathname,
      }),
      { base: API_BASE },
    );
    widget?.reset();
    setBusy(false);

    if (!result.ok) {
      showErrors([result.error]);
      return;
    }

    setStatus("");
    successText!.textContent = successMessage(copy, values.email);
    // The card keeps the form's height (up to a cap, inquiry-theme.css), so
    // the "check your inbox" screen sits calmly where the form was.
    root.style.setProperty("--inq-sent-height", `${root.offsetHeight}px`);
    body!.hidden = true;
    success!.hidden = false;
    root.classList.add("is-sent");
    success!.querySelector<HTMLElement>("h2")?.focus();
  }

  form.addEventListener("submit", (event) => void onSubmit(event));
  // Warm up: fetch the widget code while the visitor is typing.
  form.addEventListener("focusin", () => void loadAltcha(), { once: true });

  again?.addEventListener("click", () => {
    form.reset();
    clearErrors();
    root.classList.remove("is-sent");
    root.style.removeProperty("--inq-sent-height");
    success.hidden = true;
    body.hidden = false;
    fieldParts("email").input?.focus();
  });
}

for (const root of document.querySelectorAll<HTMLElement>(
  "[data-newsletter]",
)) {
  init(root);
}
