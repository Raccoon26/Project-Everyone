import type { privacyLabels } from "./privacy-labels.ts";

const root = document.querySelector<HTMLElement>("[data-privacy-request]");
if (root) void start(root);

function newCode() {
  return btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

async function start(section: HTMLElement) {
  const labels = JSON.parse(section.dataset.labels!) as ReturnType<
    typeof privacyLabels
  >;
  const secret = section.querySelector<HTMLInputElement>("#privacy-secret")!;
  const kind = section.querySelector<HTMLSelectElement>("#privacy-kind")!;
  const status = section.querySelector<HTMLElement>("[data-privacy-status]")!;
  const appeal = section.querySelector<HTMLButtonElement>(
    '[data-privacy-action="appeal"]',
  )!;
  const buttons = [
    ...section.querySelectorAll<HTMLButtonElement>("[data-privacy-action]"),
  ];
  const path = "/api/account/privacy/";
  try {
    const result = await fetch(path + "available", { cache: "no-store" });
    if (!result.ok) throw Error("Request service unavailable");
    const config = await result.json();
    if (config.available !== true || typeof config.contact !== "string")
      throw Error("Request service unavailable");
    section.querySelector("[data-privacy-contact]")!.textContent =
      labels.contact + " " + config.contact;
  } catch {
    status.textContent = labels.unavailable;
    return;
  }
  secret.value = newCode();
  secret.disabled = false;
  kind.disabled = false;
  buttons.forEach((control) => (control.disabled = false));
  for (const button of buttons)
    button.addEventListener("click", async () => {
      const action = button.dataset.privacyAction!;
      if (!/^[A-Za-z0-9_-]{43}$/u.test(secret.value)) {
        status.textContent = labels.invalid;
        return;
      }
      buttons.forEach((control) => (control.disabled = true));
      try {
        const result = await fetch(path + action, {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            secret: secret.value,
            ...(action === "submit" ? { kind: kind.value } : {}),
          }),
        });
        if (!result.ok) throw Error("Request unavailable");
        const data = await result.json();
        const state = labels[data.status as keyof typeof labels];
        if (!state || typeof data.reference !== "string")
          throw Error("Invalid status");
        const reason = labels[data.reason as keyof typeof labels];
        status.textContent = [
          labels.received + " " + data.reference,
          state,
          reason,
        ]
          .filter(Boolean)
          .join(" · ");
        appeal.hidden = data.appealAvailable !== true;
      } catch {
        status.textContent = labels.unavailable;
      } finally {
        buttons.forEach((control) => (control.disabled = false));
      }
    });
}
