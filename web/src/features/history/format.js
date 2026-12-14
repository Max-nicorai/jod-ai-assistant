// Small display helpers for the history pages.

/** What a conversation is called in the history: the teacher's own name for it, or its first question. */
export const displayName = (item) => item.title || item.question;

const DAY_MS = 24 * 60 * 60 * 1000;
const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** "Curious (7–10 yrs) · 25 students · 30 min · Skill-building", or "" when no details were given. */
export function detailsLine(details = {}, levelLabel) {
  return [
    details.age && levelLabel(details.age),
    details.classSize && `${details.classSize} students`,
    details.minutes && `${details.minutes} min`,
    details.goal,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The heading a history item is listed under: "Today", "Yesterday", "Previous 7 days", or "November 2026". */
export function dayGroup(iso, now = new Date()) {
  const days = Math.round((startOfDay(now) - startOfDay(new Date(iso))) / DAY_MS);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Previous 7 days";
  return new Date(iso).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

/** Group items (already newest first) under their day headings, keeping the order. */
export function groupByDay(items, now = new Date()) {
  const groups = [];
  for (const item of items) {
    const label = dayGroup(item.updatedAt, now);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

/** "14:32" for today, otherwise "3 Dec 2026, 14:32". */
export function formatWhen(iso, now = new Date()) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (startOfDay(date) === startOfDay(now)) return time;
  return `${date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}, ${time}`;
}
