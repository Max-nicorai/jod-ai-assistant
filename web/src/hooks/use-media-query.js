import { useSyncExternalStore } from "react";

/**
 * True while the CSS media query matches (e.g. "(max-width: 639px)"), updating when it changes.
 * For the few things CSS classes can't switch, like a shorter placeholder text on phones.
 */
export function useMediaQuery(query) {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}
