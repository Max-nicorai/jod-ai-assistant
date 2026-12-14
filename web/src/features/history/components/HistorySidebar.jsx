import HistoryPanel from "./HistoryPanel";

/** The past-questions panel beside the icon sidebar, on large screens (phones and tablets have it in the ☰ menu, layout/MobileMenu). */
export default function HistorySidebar() {
  return (
    <aside
      aria-label="Your questions"
      className="fixed top-[60px] bottom-0 left-20 z-20 hidden w-64 flex-col border-r bg-white lg:flex"
    >
      <HistoryPanel />
    </aside>
  );
}
