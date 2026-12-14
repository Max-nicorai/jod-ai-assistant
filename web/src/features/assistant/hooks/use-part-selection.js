import { useCallback, useEffect, useRef, useState } from "react";

const BLOCK = "[data-md-start]"; // set by <Markdown annotate> on paragraphs, list items, headings, tables…

const blockOf = (node) => (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest(BLOCK) ?? null;
const startOf = (el) => Number(el.dataset.mdStart);
const endOf = (el) => Number(el.dataset.mdEnd);

/** Mark the blocks inside [start, end) with a data attribute (for the pink highlight); returns an undo function. */
export function markBlocks(root, start, end, attribute) {
  if (!root) return () => {};
  const marked = [...root.querySelectorAll(BLOCK)].filter((el) => startOf(el) >= start && endOf(el) <= end);
  marked.forEach((el) => el.setAttribute(attribute, ""));
  return () => marked.forEach((el) => el.removeAttribute(attribute));
}

// The selection inside `root`, snapped to the whole blocks it touches → { start, end, top } or null.
// `top`: where to show the "Change this part" button, in pixels from the top of `root`.
function partFromSelection(root) {
  const selection = document.getSelection();
  if (!root || !selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;

  let first = blockOf(range.startContainer);
  let last = blockOf(range.endContainer);
  if (!first || !last || !root.contains(first) || !root.contains(last)) {
    // The selection starts or ends between blocks: use the innermost blocks it touches.
    const touched = [...root.querySelectorAll(BLOCK)].filter((el) => range.intersectsNode(el));
    const innermost = touched.filter((el) => !touched.some((other) => other !== el && el.contains(other)));
    if (innermost.length === 0) return null;
    first = innermost[0];
    last = innermost[innermost.length - 1];
  }
  const start = Math.min(startOf(first), startOf(last));
  const end = Math.max(endOf(first), endOf(last));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;

  const rect = range.getBoundingClientRect();
  return { start, end, top: rect.bottom - root.getBoundingClientRect().top + 6 };
}

/**
 * "Select a part → change it": watches the text selection inside one answer (`rootRef`).
 * Returns { part, lock, clear }:
 *  - part: { start, end, top } (positions in the answer's Markdown, snapped to whole blocks), or null
 *  - lock(): keep the current part while the teacher types what should change (the selection is
 *    lost as soon as they click into the box)
 *  - clear(): forget it (after sending, or on cancel)
 * The selected blocks get `data-selected` for the highlight. Only active when `enabled`.
 */
export function usePartSelection(rootRef, enabled) {
  const [part, setPart] = useState(null);
  const locked = useRef(false);

  useEffect(() => {
    if (!enabled) {
      locked.current = false;
      return undefined;
    }
    const onChange = () => {
      if (locked.current) return;
      const next = partFromSelection(rootRef.current);
      setPart((prev) =>
        prev && next && prev.start === next.start && prev.end === next.end && Math.abs(prev.top - next.top) < 2 ? prev : next
      );
    };
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, [enabled, rootRef]);

  // While disabled (e.g. the AI is busy), there's no part, whatever was selected before.
  const current = enabled ? part : null;

  // Highlight the blocks that will change.
  useEffect(
    () => (current ? markBlocks(rootRef.current, current.start, current.end, "data-selected") : undefined),
    [current, rootRef]
  );

  const lock = useCallback(() => {
    locked.current = true;
  }, []);
  const clear = useCallback(() => {
    locked.current = false;
    setPart(null);
    document.getSelection()?.removeAllRanges();
  }, []);

  return { part: current, lock, clear };
}
