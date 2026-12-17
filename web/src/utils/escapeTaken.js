// Menus, dialogs, popovers and selects that close on Esc, by their ARIA role (Radix sets these). One that is
// already closing (data-state="closed", still fading out) doesn't count.
const OPEN_LAYER = ["dialog", "alertdialog", "menu", "listbox"].map((role) => `[role="${role}"]:not([data-state="closed"])`).join(",");

// Where Esc does something of its own while the cursor is there: a search box (the browser clears its text),
// or an inline box that closes on Esc (marked `data-closes-on-esc`, e.g. renaming a conversation).
const OWN_ESC = 'input[type="search"],[data-closes-on-esc]';

/**
 * True when this Esc press belongs to something else on the page: an open menu or dialog, or the box
 * the cursor is in (see above).
 * Call it from a CAPTURING window listener: those run first, while the menu is still open. A normal listener
 * runs after the menu has handled Esc, and may find it gone already.
 */
export const isEscapeTaken = (event) =>
  document.querySelector(OPEN_LAYER) !== null || Boolean(event.target?.closest?.(OWN_ESC));
