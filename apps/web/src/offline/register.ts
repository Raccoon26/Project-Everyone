interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: string }>;
}
let installation: InstallEvent | undefined;
let registered: Promise<ServiceWorkerRegistration> | undefined;
export const installAvailable = () => Boolean(installation);
export const standalone = () =>
  matchMedia("(display-mode: standalone)").matches ||
  Boolean((navigator as Navigator & { standalone?: boolean }).standalone);

globalThis.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installation = event as InstallEvent;
  document.dispatchEvent(new Event("pe-install-ready"));
});

export async function installApplication() {
  const available = installation;
  if (!available) return false;
  installation = undefined;
  return (await available.prompt()).outcome === "accepted";
}

export function offlineRegistration() {
  if (
    !document.querySelector('meta[name="pe-offline"]') ||
    document.querySelector('meta[name="pe-packed-test"]') ||
    !globalThis.isSecureContext ||
    !navigator.serviceWorker
  )
    return Promise.reject(new Error("unavailable"));
  return (registered ??= navigator.serviceWorker
    .getRegistration("/")
    .then(
      (current) =>
        current ??
        navigator.serviceWorker.register("/service-worker.js", {
          scope: "/",
          updateViaCache: "none",
        }),
    )
    .catch((error) => {
      registered = undefined;
      throw error;
    }));
}
