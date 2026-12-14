import { Suspense, useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import SectionLoader from "@/components/loaders/SectionLoader";
import { ROUTES } from "@/constants/routes";
import HistorySidebar from "@/features/history/components/HistorySidebar";
import { cn } from "@/lib/utils";
import LazyErrorBoundary from "@/utils/LazyErrorBoundary";
import Header from "./Header";
import MobileMenu from "./MobileMenu";
import Sidebar from "./Sidebar";

// Pages that show the past-questions panel: next to the icon sidebar on large screens, and in the
// ☰ slide-out menu (MobileMenu) on tablets. On phones the ☰ menu is on every page (it also has the pages
// and Log out there).
const withHistoryPanel = (pathname) => pathname === ROUTES.HOME || pathname.startsWith(ROUTES.HISTORY);

// App shell in the JOD web app layout: fixed top bar (60px), fixed left icon sidebar (5rem),
// light grey page (#fafafa) with 20px padding. See jod-web/styles/DashboardLayout.css.
// On the Ask and History pages, large screens also get the past-questions panel (16rem) beside it.
export default function Layout() {
  const location = useLocation();
  const showHistory = withHistoryPanel(location.pathname);

  // Each page (e.g. a different past question from the panel) opens at the top, not at the old scroll spot.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  return (
    <div className="min-h-svh bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <Header start={<MobileMenu showHistory={showHistory} />} />
      <Sidebar />
      {showHistory && <HistorySidebar />}
      <main
        id="main-content"
        tabIndex={-1}
        className={cn("pt-[60px] outline-none md:pl-20", showHistory && "lg:pl-[21rem]")}
      >
        {/* The Ask page spans the whole width (its chat scrolls at the right edge) and centres its own content. */}
        <div className={location.pathname === ROUTES.HOME ? "w-full" : "mx-auto w-full max-w-5xl p-5 pb-12"}>
          {/* The header and sidebar stay visible while a page chunk loads or fails. */}
          <LazyErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<SectionLoader />}>
              <Outlet />
            </Suspense>
          </LazyErrorBoundary>
        </div>
      </main>
    </div>
  );
}
