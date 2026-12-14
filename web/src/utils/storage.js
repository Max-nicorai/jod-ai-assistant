// Safe Web Storage wrappers. Access can throw (privacy mode, blocked site data, quota, sandboxed iframes).
function createStore(getStorage) {
  return {
    get(key) {
      try { return getStorage().getItem(key); } catch { return null; }
    },
    set(key, value) {
      try { getStorage().setItem(key, value); return true; } catch { return false; }
    },
    remove(key) {
      try { getStorage().removeItem(key); } catch { /* ignore */ }
    },
    /** True only if a write followed by a read actually works. */
    isAvailable() {
      const probe = "__storage_probe__";
      try {
        const s = getStorage();
        s.setItem(probe, probe);
        const ok = s.getItem(probe) === probe;
        s.removeItem(probe);
        return ok;
      } catch {
        return false;
      }
    },
  };
}

export const storage = createStore(() => window.localStorage);
export const sessionStore = createStore(() => window.sessionStorage);
