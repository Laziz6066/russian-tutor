// Registers the service worker (offline support). The app works without it,
// so a failure is only logged. The address is relative because the site is
// served from a sub-folder (https://<user>.github.io/russian-tutor/).
//
// A new version takes over by itself (skipWaiting + claim in sw.js) but the
// page is never reloaded: she may be in the middle of a lesson, and the next
// launch uses the new files.

/**
 * @param {{serviceWorker?: {register: (url: string) => Promise<unknown>}}} [nav]
 * @param {{error: (...args: unknown[]) => void}} [log]
 * @returns {Promise<boolean>} true when registration succeeded
 */
export async function registerServiceWorker(nav = navigator, log = console) {
  if (!nav.serviceWorker) return false;
  try {
    await nav.serviceWorker.register("./sw.js");
    return true;
  } catch (error) {
    log.error("Service worker registration failed", error);
    return false;
  }
}
