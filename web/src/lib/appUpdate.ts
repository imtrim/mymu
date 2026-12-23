import { usePlayer } from "@/player";

const RELOAD_FLAG = "mc-reloaded-for-update";

function currentEntry() {
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return script ? new URL(script.src, location.href).pathname : null;
}

export async function hasNewVersion() {
  const current = currentEntry();
  if (!current) {
    return false;
  }
  try {
    const response = await fetch("/", { cache: "no-store", headers: { Accept: "text/html" } });
    if (!response.ok) {
      return false;
    }
    const html = await response.text();
    const latest = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1];
    return Boolean(latest && new URL(latest, location.href).pathname !== current);
  } catch {
    return false;
  }
}

export function reloadIfIdle() {
  if (usePlayer.getState().playing) {
    return false;
  }
  location.reload();
  return true;
}

export async function checkForUpdate() {
  void navigator.serviceWorker?.getRegistration().then((registration) => registration?.update());
  if (await hasNewVersion()) {
    return reloadIfIdle() ? "reloading" : "pending";
  }
  return "current";
}

export function installUpdateHooks() {
  window.addEventListener("vite:preloadError", (event) => {
    if (sessionStorage.getItem(RELOAD_FLAG)) {
      return;
    }
    event.preventDefault();
    sessionStorage.setItem(RELOAD_FLAG, "1");
    location.reload();
  });
  window.setTimeout(() => sessionStorage.removeItem(RELOAD_FLAG), 10_000);

  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      return;
    }
    if (hiddenAt && Date.now() - hiddenAt > 5 * 60_000) {
      void checkForUpdate();
    }
  });
}
