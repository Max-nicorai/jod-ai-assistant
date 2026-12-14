import { MessageSquarePlus, Pin, Search } from "lucide-react";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ROUTES } from "@/constants/routes";
import { cn } from "@/lib/utils";
import { forgetChat, rememberedChat } from "@/shared/currentChat";
import { displayName, groupByDay } from "../format";
import { useGetHistoryQuery } from "../historyApi";
import ClearHistory from "./ClearHistory";
import HistoryRow from "./HistoryRow";

/**
 * The past-questions panel's contents: "New question" on top, then this
 * browser's questions as one-line titles: pinned ones first ("Pinned", the most recently pinned on top),
 * then the rest grouped by day, newest first. The open question is highlighted.
 * The search box filters by name, question or attached file name. Each row can be renamed, pinned or
 * deleted from its "⋯" menu (HistoryRow), and "Clear history" at the bottom deletes them all (ClearHistory).
 * Shown in two places, inside a flex column: beside the icon sidebar on large screens (HistorySidebar)
 * and in the slide-out drawer on phones and tablets (layout/MobileMenu, the ☰ menu).
 */
export default function HistoryPanel() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { data: items = [], isLoading, isError, refetch } = useGetHistoryQuery();
  const [search, setSearch] = useState("");

  const text = search.trim().toLowerCase();
  const visible = text
    ? items.filter(
        (it) =>
          displayName(it).toLowerCase().includes(text) ||
          it.question.toLowerCase().includes(text) ||
          it.files?.some((f) => f.name.toLowerCase().includes(text))
      )
    : items;
  const pinned = visible.filter((it) => it.pinned); // already in pin order (server, or just pinned: on top)
  // The rest by last use, newest first (a conversation just unpinned goes back to its own day).
  const rest = visible.filter((it) => !it.pinned).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const groups = [...(pinned.length ? [{ label: "Pinned", items: pinned }] : []), ...groupByDay(rest)];

  // A fresh `state` value makes the Ask page start over, even when it's already open (see AppRoutes).
  const startNew = () => {
    forgetChat(); // before navigating, so the history panel stops highlighting the old conversation at once
    navigate(ROUTES.HOME, { state: { fresh: Date.now() } });
  };

  return (
    <>
      <div className="p-3">
        <button
          type="button"
          onClick={startNew}
          className={cn(
            "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors",
            // On the Ask page with a conversation open, that conversation's row is highlighted instead.
            pathname === ROUTES.HOME && !rememberedChat() ? "bg-brand-soft text-brand-strong" : "text-[#2c3e50] hover:bg-[#f2f2f2]"
          )}
        >
          <MessageSquarePlus className="size-4 shrink-0" aria-hidden="true" />
          New question
        </button>
        {items.length > 0 && (
          <div className="relative mt-2">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search your questions"
              aria-label="Search your questions"
              className="h-8 w-full rounded-md border bg-white pr-2 pl-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/20"
            />
          </div>
        )}
      </div>

      <nav aria-label="Past questions" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {isLoading ? (
          <div className="space-y-2 px-3 pt-2" aria-label="Loading your questions">
            {[80, 65, 90, 55, 70].map((w) => (
              <div key={w} className="h-4 animate-pulse rounded bg-muted" style={{ width: `${w}%` }} />
            ))}
          </div>
        ) : isError ? (
          <p className="px-3 pt-2 text-xs text-muted-foreground">
            Couldn't load your questions.{" "}
            <button type="button" onClick={refetch} className="text-brand-strong underline underline-offset-2">
              Try again
            </button>
          </p>
        ) : items.length === 0 ? (
          <p className="px-3 pt-2 text-xs leading-relaxed text-muted-foreground">
            Your questions will appear here, so you can read the answers again any time.
          </p>
        ) : visible.length === 0 ? (
          <p className="px-3 pt-2 text-xs text-muted-foreground">No questions match "{search.trim()}".</p>
        ) : (
          groups.map((group) => (
            <section key={group.label} aria-label={group.label} className="pt-3 first:pt-1">
              <h2 className="flex items-center gap-1 px-3 pb-1 font-sans text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                {group.label === "Pinned" && <Pin className="size-3" aria-hidden="true" />}
                {group.label}
              </h2>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <li key={item.id}>
                    <HistoryRow item={item} />
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </nav>

      {items.length > 0 && <ClearHistory count={items.length} />}
    </>
  );
}
