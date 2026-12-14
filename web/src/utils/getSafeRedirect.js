// Where to go after logging in, from the login page's ?redirect=… value. Only pages of this app
// are allowed ("/documents", "/history/…"), never another site ("//evil.com", "https://…") or the
// login page itself, so a crafted link can't send a teacher somewhere else after they log in.
import { ROUTES } from "@/constants/routes";

export function getSafeRedirect(value, fallback = "/") {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return fallback;
  }
  try {
    const url = new URL(value, "http://app.local");
    if (url.origin !== "http://app.local" || url.pathname === ROUTES.LOGIN) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
