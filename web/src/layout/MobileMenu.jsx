import { Menu } from "lucide-react";
import { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import HistoryPanel from "@/features/history/components/HistoryPanel";
import { cn } from "@/lib/utils";
import { NAV } from "@/shared/config/routes.config";
import UserMenu from "./UserMenu";

/**
 * The slide-out menu (☰, top bar left) for screens without the full sidebars, in the style of Claude's app:
 * - phones (no icon sidebar): the pages (Ask, Documents), the past questions and the account (name, Log out),
 *   so the top bar itself only needs ☰, the logo and "New question".
 * - tablets: only on the Ask and History pages, with just the past questions (pages and account are in the
 *   icon sidebar and the top bar there).
 * Large screens show the past questions beside the sidebar instead (HistorySidebar), so ☰ is hidden there.
 * It closes by itself on any navigation (opening a question, a page, "New question"), and with ✕, Esc or a
 * tap outside it. Everything in the past-questions panel works here too (search, pin, rename, delete).
 */
export default function MobileMenu({ showHistory }) {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  // Close on any navigation, Back/Forward included: React Router gives every navigation a new location
  // object. (Not the location key: the first page loaded and the page Back returns to can share one.)
  const [shownFor, setShownFor] = useState(location);
  if (shownFor !== location) {
    setShownFor(location);
    setOpen(false);
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          aria-label="Open menu"
          title="Menu"
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-full text-[#1f2937] transition-colors hover:bg-[#f3f4f6] active:bg-[#eceef1]",
            showHistory ? "lg:hidden" : "md:hidden"
          )}
        >
          <Menu className="size-[22px]" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </SheetTrigger>

      <SheetContent side="left" className="w-[300px] max-w-[85vw] gap-0 bg-white p-0" aria-describedby={undefined}>
        <SheetHeader className="flex-row items-center gap-2.5 px-4 py-3">
          <img src="/jod_logo.png" width={32} height={32} alt="" className="size-8" />
          <SheetTitle className="font-sans text-[15px] font-medium text-[#1f2937]">AI Teaching Assistant</SheetTitle>
        </SheetHeader>

        {/* Phones only: the pages (the icon sidebar has them on larger screens). */}
        <nav aria-label="Main navigation" className="px-3 pb-1 md:hidden">
          <ul className="space-y-0.5">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      "flex h-10 items-center gap-3 rounded-lg px-3 text-[15px] text-[#1f2937] transition-colors hover:bg-[#f3f4f6]",
                      isActive && "bg-brand-soft font-medium text-brand-strong hover:bg-brand-soft"
                    )
                  }
                >
                  <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex min-h-0 flex-1 flex-col border-t max-md:mt-1">
          <HistoryPanel />
        </div>

        {/* Phones only: who is logged in, and Log out (in the top bar on larger screens). */}
        <div className="border-t px-4 py-3 md:hidden">
          <UserMenu variant="menu" />
        </div>
      </SheetContent>
    </Sheet>
  );
}
