const APP_STORAGE_PREFIX = "suuronen.";

function clearStorage() {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = window[name];
      Object.keys(storage)
        .filter((key) => key.startsWith(APP_STORAGE_PREFIX))
        .forEach((key) => storage.removeItem(key));
    } catch {
      // ignore storage failures
    }
  }
}

// Reload the page after this: open apps still hold their old state.
export async function resetAppData() {
  clearStorage();
  // The terminal saves itself as the page closes; this listener was added later, so it runs after that.
  window.addEventListener("pagehide", clearStorage);

  if ("caches" in window) {
    try {
      const cacheKeys = await window.caches.keys();
      await Promise.all(cacheKeys.map((key) => window.caches.delete(key)));
    } catch {
      // ignore cache storage failures
    }
  }
}
