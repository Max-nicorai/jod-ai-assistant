// Safe sessionStorage. Access can throw (privacy mode, blocked site data, quota, sandboxed iframes).
export const sessionStore = {
  get(key) {
    try { return window.sessionStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { window.sessionStorage.setItem(key, value); return true; } catch { return false; }
  },
  remove(key) {
    try { window.sessionStorage.removeItem(key); } catch { /* ignore */ }
  },
  /** True only if a write followed by a read actually works. */
  isAvailable() {
    const probe = "__storage_probe__";
    const ok = this.set(probe, probe) && this.get(probe) === probe;
    this.remove(probe);
    return ok;
  },
};
